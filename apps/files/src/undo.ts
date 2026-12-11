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
// A new file, a write with no file before it or with `checkpoint: false`, and a checkpoint kept offer none: Files has no
// action that deletes, and a kept checkpoint changes no file. Pure.
import { contentHash } from "./core";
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
