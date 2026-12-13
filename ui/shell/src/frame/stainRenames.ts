// Stain (Labs, off by default; round one hundred and ten). The What Stain kept sheet follows a file the person renamed in Files
// since the Agent put a page's value into it (../state/stainMoves.ts). This hears those renames, the same two Kin hears
// (./kinMoves.ts), on its own and whether or not Kin is on: Files' `files.moved {from, to}` after its own Rename dialog, read
// only from a Files frame with that frame's own workspace (never the message's), and the answer `{path, from}` to Files'
// `files.rename.v1` that the bar ran for the person (the bar's Undo of a rename included), in the workspace it was asked in.
// Each is kept only when the Stain switch, read again, is on. A rename an agent or another app asks for through the action is
// not heard (its answer goes to that caller only); the Agent follows its own run's renames itself. Nothing is passed on, read,
// written or opened, and nothing leaves Mini.
//
// Round one hundred and thirteen: once a rename is kept, the Agent's frames open in this window are told it, paths only:
// `command labs.stain.moved {from, path, workspace}` (`tellAgentStainMoved`), so the Agent's own memory sheet follows it in the
// Agent's storage as it follows its own run's renames (apps/agent/src/ui/stainMovedHeard.ts). Nothing else is passed on: no
// value, site, note or file text. A rename not kept (the switch off, a bad path) tells nothing, and no other app is told.
import { movedPath } from "../state/bridgeMsg";
import { AGENT_APP } from "../state/labs";
import { noteStainMove } from "../state/stainMoves";
import { broadcast, tapFrameMessages, type FrameCtx } from "./bridge";
import { FILES_APP, FILES_RENAME_ACTION } from "./kinMoves";

/** The command the Agent listens for (apps/agent/src/ui/stainMovedHeard.ts `STAIN_MOVED_COMMAND`). */
export const STAIN_MOVED_COMMAND = "labs.stain.moved";

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";

/** The command for a kept rename: two workspace paths and the workspace, nothing else. Pure. */
export const stainMovedCommand = (move: { workspace: string; from: string; to: string }) =>
  ({ type: "command", name: STAIN_MOVED_COMMAND, args: { from: move.from, path: move.to, workspace: move.workspace } });

/** Tell the Agent's ready frames in this window of a kept rename. */
export function tellAgentStainMoved(move: { workspace: string; from: string; to: string }): void {
  broadcast(stainMovedCommand(move), (c) => c.appId === AGENT_APP);
}

export interface StainRenameDeps {
  /** Keep the rename for Stain (the switch read again); whether it was kept. */
  keep?: (move: { workspace: string; from: string; to: string }) => Promise<boolean>;
  /** Tell the Agent's frames of a kept rename. */
  tell?: (move: { workspace: string; from: string; to: string }) => void;
}

/** Keep a rename the person made in Files and, once kept, tell the Agent's frames. Answers whether it was kept; never rejects. */
export async function keepStainRename(move: { workspace: string; from: string; to: string }, deps: StainRenameDeps = {}): Promise<boolean> {
  let kept = false;
  try { kept = await (deps.keep ?? noteStainMove)(move); } catch { kept = false; }
  if (kept) { try { (deps.tell ?? tellAgentStainMoved)({ workspace: move.workspace, from: move.from, to: move.to }); } catch { /* no frame */ } }
  return kept;
}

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
  void keepStainRename({ workspace, from, to });
  return true;
}

/** Keep the person's renames in Files for Stain while its switch is on. Idempotent. Main window only. */
export function wireStainRenames(): void {
  if (undo) return;
  const stopTap = tapFrameMessages((ctx, msg) => {
    if (msg.type !== "files.moved" || ctx.appId !== FILES_APP) return;
    const workspace = workspaceOf(ctx);
    if (workspace) void keepStainRename({ workspace, from: msg.from, to: msg.to });
  });
  undo = () => { stopTap(); };
}

/** Test hook: stop hearing renames. */
export function resetStainRenamesForTest(): void {
  undo?.();
  undo = null;
}
