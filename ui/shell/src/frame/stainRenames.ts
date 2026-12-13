// Stain (Labs, off by default; round one hundred and ten). The What Stain kept sheet follows a file the person renamed in Files
// since the Agent put a page's value into it (../state/stainMoves.ts). This hears those renames, the same two Kin hears
// (./kinMoves.ts), on its own and whether or not Kin is on: Files' `files.moved {from, to}` after its own Rename dialog, read
// only from a Files frame with that frame's own workspace (never the message's), and the answer `{path, from}` to Files'
// `files.rename.v1` that the bar ran for the person (the bar's Undo of a rename included), in the workspace it was asked in.
// Each is kept only when the Stain switch, read again, is on. A rename an agent or another app asks for through the action is
// not heard (its answer goes to that caller only); the Agent follows its own run's renames itself. Nothing is passed on, read,
// written or opened, and nothing leaves Mini.
import { movedPath } from "../state/bridgeMsg";
import { noteStainMove } from "../state/stainMoves";
import { tapFrameMessages, type FrameCtx } from "./bridge";
import { FILES_APP, FILES_RENAME_ACTION } from "./kinMoves";

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";

let undo: (() => void) | null = null;

/**
 * The bar ran Files' `files.rename.v1` and the host answered `output` (`{path, from}`) for it, in `workspace`. Keeps the rename
 * for Stain when its switch is on. Answers whether it was a rename to keep (the switch is read after). Any other app or action,
 * and an answer without two different workspace paths, is not.
 */
export function noteStainBarRename(action: { appId: string; id: string }, output: unknown, workspace: string): boolean {
  if (!undo || action.appId !== FILES_APP || action.id !== FILES_RENAME_ACTION || !workspace) return false;
  const { path: to, from } = (output && typeof output === "object" ? output : {}) as { path?: unknown; from?: unknown };
  if (!movedPath(from) || !movedPath(to) || from === to) return false;
  void noteStainMove({ workspace, from, to });
  return true;
}

/** Keep the person's renames in Files for Stain while its switch is on. Idempotent. Main window only. */
export function wireStainRenames(): void {
  if (undo) return;
  const stopTap = tapFrameMessages((ctx, msg) => {
    if (msg.type !== "files.moved" || ctx.appId !== FILES_APP) return;
    const workspace = workspaceOf(ctx);
    if (workspace) void noteStainMove({ workspace, from: msg.from, to: msg.to });
  });
  undo = () => { stopTap(); };
}

/** Test hook: stop hearing renames. */
export function resetStainRenamesForTest(): void {
  undo?.();
  undo = null;
}
