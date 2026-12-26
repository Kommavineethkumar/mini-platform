// "The bar knows the pane", one undo in Files (CONTRACT "Undo from the bar"; hub command.html#bar: "one undo, ⌘Z, for 10
// minutes, is the safety net instead of a confirm dialog"). Files' changes run from the bar with no confirm step, so each
// one that Files can take back answers with an `undo` hint: one of Files' own actions and its input. The shell keeps the
// newest for 10 minutes in the window's memory and runs it only on the person's press. The hint carries paths, a
// checkpoint id and a content hash, never a file's text.
//
// - A write that kept a checkpoint first: put that checkpoint back, only while the file still holds what was written
//   (the restore's own review check refuses otherwise, so a later edit is never lost).
// - A restore that kept the file first ("Before restore"): put that back, under the same check.
// - A rename: rename it back (the rename refuses when the old name has been taken since).
// - A bookmark added or removed: the other one, only when it changed the list.
// - A move to Trash: put it back from Trash (a name taken since then keeps both).
// - A move to another folder: move it back, only when it kept its name there.
// - A move that gave a new name as well: back where it was, under the old one. A folder it made stays, empty.
// - A tidy: every file it moved goes back where its old name is still free, from the list Files kept (tidyActions.ts).
// - A new file (created, or written where there was none): to Trash, only while it still holds what was written. Folders
//   the write made on the way stay, empty.
// - A copy: to Trash, only while nothing in it changed since (the names, sizes and times of all it holds).
// - Several files written at once: those that still hold what was written go to Trash as one item (writeMany.ts).
// - Files put back from a kept folder: what they replaced comes out of Trash again, each file only while it is as it was put
//   back (keepfolder/putBack.ts).
// A write over a file with `checkpoint: false` and a checkpoint kept offer none: the first keeps nothing to go back to, and
// the second changes no file. No undo deletes: the only action that does is "empty Trash", which the bar never runs as one. Pure.
import { contentHash, type TrashItem } from "./core";
import { parentPath } from "./policy";

export interface FilesUndo { action: string; input: Record<string, unknown>; title: string }

const NAME_MAX = 40;

/** A path's own name, cut in the middle past `max` characters, so the line stays within the shell's 80. */
function nameOf(path: string, max = NAME_MAX): string {
  const name = path.split("/").at(-1) || path;
  const chars = [...name];
  if (chars.length <= max) return name;
  const half = Math.floor((max - 1) / 2);
  return `${chars.slice(0, half).join("")}…${chars.slice(-half).join("")}`;
}

const quoted = (path: string, max = NAME_MAX) => path ? `“${nameOf(path, max)}”` : "the workspace folder";

/** Put the file back as it was before a write, from the checkpoint the write kept, while it still holds `written`. */
export function undoWrite(path: string, checkpointId: string | undefined, beforeHash: string | undefined, written: string): FilesUndo | undefined {
  if (!checkpointId) return undefined;
  const hash = contentHash(written);
  if (beforeHash === hash) return undefined; // the write changed nothing
  return {
    action: "files.checkpoint.restore.v1",
    input: { id: checkpointId, review: { path, currentHash: hash } },
    title: `Put ${quoted(path)} back as it was before the write`,
  };
}

/** Put the file back as it was before a restore, from the checkpoint the restore kept, while it still holds `restored`. */
export function undoRestore(path: string, safetyCheckpointId: string | undefined, beforeHash: string | undefined, restored: string): FilesUndo | undefined {
  if (!safetyCheckpointId) return undefined;
  const hash = contentHash(restored);
  if (beforeHash === hash) return undefined; // the restore changed nothing
  return {
    action: "files.checkpoint.restore.v1",
    input: { id: safetyCheckpointId, review: { path, currentHash: hash } },
    title: `Put ${quoted(path)} back as it was before the restore`,
  };
}

/** Rename `to` back to the name it had at `from`. */
export function undoRename(from: string, to: string): FilesUndo | undefined {
  if (!from || !to || from === to || parentPath(from) !== parentPath(to)) return undefined;
  return {
    action: "files.rename.v1",
    input: { path: to, name: from.split("/").at(-1) ?? from },
    title: `Rename ${quoted(to, 28)} back to ${quoted(from, 28)}`, // two names share the line
  };
}

/** Take back a bookmark added (`added`) or removed, only when the list changed. */
export function undoBookmark(path: string, added: boolean, before: readonly string[], after: readonly string[]): FilesUndo | undefined {
  const changed = added ? !before.includes(path) && after.includes(path) : before.includes(path) && !after.includes(path);
  if (!changed) return undefined;
  return added
    ? { action: "files.bookmark.remove.v1", input: { path }, title: `Remove the bookmark on ${quoted(path)}` }
    : { action: "files.bookmark.add.v1", input: { path }, title: `Bookmark ${quoted(path)} again` };
}

/** Put a trashed item back where it came from. */
export function undoTrash(item: Pick<TrashItem, "id" | "name">): FilesUndo {
  return { action: "files.trash.restore.v1", input: { id: item.id }, title: `Put ${quoted(item.name)} back from Trash` };
}

export const undoFromTrash = (path: string): FilesUndo => ({ action: "files.trash.v1", input: { path }, title: `Move ${quoted(path)} to Trash again` });

/** Move `to` back into the folder it came from, only when it kept its name (a clash renamed it, and moving back would rename it again). */
export function undoMove(from: string, to: string): FilesUndo | undefined {
  if (!from || !to || from === to || (from.split("/").at(-1) ?? from) !== (to.split("/").at(-1) ?? to)) return undefined;
  return { action: "files.move.v1", input: { path: to, to: parentPath(from) }, title: `Move ${quoted(to, 28)} back to ${quoted(parentPath(from), 28)}` };
}

/** Put a file that was moved and named in one go back where it was, under its old name. */
export function undoNamedMove(from: string, to: string): FilesUndo | undefined {
  if (!from || !to || from === to) return undefined;
  return { action: "files.move.v1", input: { path: to, to: parentPath(from), name: from.split("/").at(-1) ?? from }, title: `Put ${quoted(from, 28)} back in ${quoted(parentPath(from), 28)}` };
}

/** Put back what one tidy moved. The list of moves stays in Files' own storage; the hint carries only its id. */
export function undoTidy(id: string, path: string, moved: number): FilesUndo {
  return { action: "files.tidy.undo.v1", input: { id }, title: `Put ${moved === 1 ? "1 file" : `${moved} files`} back in ${quoted(path, 28)}` };
}

/** A file that was not there before, to Trash while it still holds `written`. */
export function undoNewFile(path: string, written: string): FilesUndo {
  return { action: "files.trash.v1", input: { path, expectedRevision: contentHash(written) }, title: `Move ${quoted(path)} to Trash` };
}

/** A copy, to Trash while it is as the copy left it. */
export function undoCopy(path: string, state: string): FilesUndo {
  return { action: "files.trash.v1", input: { path, expectedState: state }, title: `Move ${quoted(path)} to Trash` };
}

/** A new folder, to Trash while there is nothing in it. */
export function undoFolder(path: string, state: string): FilesUndo {
  return { action: "files.trash.v1", input: { path, expectedState: state }, title: `Move ${quoted(path)} to Trash` };
}

/** What one putting back from a kept folder did. What it replaced waits in Trash; the hint carries only an id. */
export function undoPutBack(id: string, path: string, items: number): FilesUndo {
  return { action: "files.folder.checkpoint.undo.v1", input: { id }, title: `Undo putting back ${items === 1 ? "1 item" : `${items} items`} in ${quoted(path, 28)}` };
}

/** The files one call wrote, to Trash. Their names stay in Files' own storage; the hint carries only its id. */
export function undoWriteMany(id: string, folder: string, names: readonly string[]): FilesUndo {
  const [one] = names;
  return { action: "files.write.many.undo.v1", input: { id }, title: names.length === 1 && one ? `Move ${quoted(one)} to Trash` : `Move ${names.length} files in ${quoted(folder, 28)} to Trash` };
}
