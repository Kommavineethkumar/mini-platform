// Kin (labs, round eighty-three): Files tells Mini's window that the person renamed a file or folder here, so the Editor's
// maker and Copy links can follow it (apps/editor/src/kinMoves.ts). Files keeps its own bookmarks, Recent and checkpoints in
// step itself (worker.ts `files.rename.v1`); the Editor keeps its records in storage Files cannot reach, and Files may not
// call the Editor. So only after a rename the person made in Files' own Rename dialog, Files posts `files.moved {from, to}`:
// the two workspace paths and nothing else. The shell reads it only from Files and only with Kin on, and passes it to the
// Editor (ui/shell/src/frame/kinMoves.ts). A rename an agent or another app asked for through the action posts nothing; one
// the person ran from Mini's bar, or the bar's Undo of a rename, the shell sees in the host's answer to its own call (round
// ninety), so Files posts nothing for it either.

/** The message Files posts (ui/shell/src/state/bridgeMsg.ts `files.moved`). */
export const FILES_MOVED = "files.moved";

type Post = (msg: Record<string, unknown>) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** Say that the person renamed `from` to `to` (workspace paths). A name that did not change says nothing. Answers whether it said. */
export function tellMoved(from: string, to: string, post: Post = postToShell): boolean {
  if (!from || !to || from === to) return false;
  post({ type: FILES_MOVED, from, to });
  return true;
}
