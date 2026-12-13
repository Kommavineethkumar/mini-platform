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
//
// Round one hundred and twenty-two (round one hundred and thirteen's gap): a rename kept while no Agent view was open in this
// window reached no Agent, so a view opened later still named the file at its old path. Now each kept rename is marked once an
// Agent frame was told it (`told`, ../state/stainMoves.ts), and when an Agent frame gets ready (a first load or a reload) the
// window reads the Stain switch again and, with it on, tells that frame the kept renames of its own workspace not told yet,
// oldest first, one `labs.stain.moved` command each, the same shape as above (`catchUpStainMoved`). A rename told live also
// tells, first, any earlier one of its workspace still untold, so the Agent always hears them in order. The Agent's move rule is
// safe to hear twice (apps/agent/src/core/stain-carry.ts `renameSpots`). With the switch off nothing is told.
//
// Round one hundred and twenty-five (round one hundred and twenty-two's gap): an Agent view that is not a chat (Stream, a task
// plan or proposal card, the hand-off preview) was told a rename and it was marked told, though that view follows nothing, so a
// chat opened later never heard it. Now each `labs.stain.moved` command goes with an id and waits for the view's answer
// (`commandResult`, as any command the shell asks): only a view that followed it answers `{followed: true}` (the Agent's chat
// views, apps/agent/src/ui/stainMovedHeard.ts `answerStainMoved`), and a rename is marked told only once a view answered so,
// and only with every earlier one it was told with (oldest first). A view that answers anything else, or nothing within
// `STAIN_MOVED_ANSWER_MS`, leaves it untold for the next view. Nothing new is kept.
import { movedPath } from "../state/bridgeMsg";
import { AGENT_APP } from "../state/labs";
import { stainLabOn } from "../state/stainKeptAsk";
import type { FrameCommandReply } from "../state/bridgeMsg";
import { markStainMovesTold, noteStainMove, untoldStainMoves, type StainMove } from "../state/stainMoves";
import { callFrame, framesOf, onFrameReady, tapFrameMessages, type FrameCtx } from "./bridge";
import { FILES_APP, FILES_RENAME_ACTION } from "./kinMoves";

/** The command the Agent listens for (apps/agent/src/ui/stainMovedHeard.ts `STAIN_MOVED_COMMAND`). */
export const STAIN_MOVED_COMMAND = "labs.stain.moved";

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";

/** The command for a kept rename: two workspace paths and the workspace, nothing else. Pure. */
export const stainMovedCommand = (move: { workspace: string; from: string; to: string }) =>
  ({ type: "command", name: STAIN_MOVED_COMMAND, args: { from: move.from, path: move.to, workspace: move.workspace } });

const readyAgents = (): FrameCtx[] => framesOf(AGENT_APP).filter((c) => c.ready);

/** Round one hundred and twenty-five: how long the window waits for an Agent view to answer that it followed a rename. */
export const STAIN_MOVED_ANSWER_MS = 10_000;

/** Whether a view's answer to `labs.stain.moved` says it followed the rename (`{followed: true}`, nothing else). Pure. */
export const stainMovedFollowed = (reply: FrameCommandReply): boolean =>
  !reply.error && !!reply.output && typeof reply.output === "object" && (reply.output as { followed?: unknown }).followed === true;

/**
 * Tell these Agent frames each rename, oldest first, one `labs.stain.moved` command each, and wait for their answers. Marks
 * told the renames, from the oldest, that at least one frame answered it followed, stopping at the first that none did (so a
 * later one is never marked before an earlier one). Answers how many it told; never rejects.
 */
async function tellAndMark(agents: readonly FrameCtx[], moves: readonly StainMove[]): Promise<number> {
  if (!agents.length || !moves.length) return 0;
  const asked = moves.map((m) => Promise.all(agents.map((c) => callFrame(c, STAIN_MOVED_COMMAND, stainMovedCommand(m).args, STAIN_MOVED_ANSWER_MS))));
  let replies: FrameCommandReply[][] = [];
  try { replies = await Promise.all(asked); } catch { replies = []; }
  const missed = moves.findIndex((_, i) => !(replies[i] ?? []).some(stainMovedFollowed));
  markStainMovesTold(missed < 0 ? moves : moves.slice(0, missed));
  return moves.length;
}

/**
 * Tell the Agent's ready frames in this window of a kept rename: every kept rename of its workspace not told yet, oldest first
 * (the one just kept is the last), and mark told those a view answered it followed. With no Agent frame ready nothing is told,
 * and they wait for one.
 */
export async function tellAgentStainMoved(move: { workspace: string; from: string; to: string }): Promise<void> {
  await tellAndMark(readyAgents(), untoldStainMoves(move.workspace));
}

/**
 * Round one hundred and twenty-two: an Agent frame got ready. With the Stain switch on (read again), tell it the kept renames
 * of its own workspace that no Agent view has followed yet, oldest first, and mark told those it answered it followed (round
 * one hundred and twenty-five). Answers how many it told; never rejects. Nothing for another app, a frame with no workspace,
 * one closed meanwhile, or with the switch off.
 */
export async function catchUpStainMoved(ctx: FrameCtx, labOnNow: () => Promise<boolean> = stainLabOn): Promise<number> {
  const workspace = workspaceOf(ctx);
  if (ctx.appId !== AGENT_APP || !workspace) return 0;
  let on = false;
  try { on = await labOnNow(); } catch { on = false; }
  if (!on || !ctx.ready || !framesOf(AGENT_APP).includes(ctx)) return 0;
  return tellAndMark([ctx], untoldStainMoves(workspace));
}

export interface StainRenameDeps {
  /** Keep the rename for Stain (the switch read again); whether it was kept. */
  keep?: (move: { workspace: string; from: string; to: string }) => Promise<boolean>;
  /** Tell the Agent's frames of a kept rename. */
  tell?: (move: { workspace: string; from: string; to: string }) => unknown;
}

/** Keep a rename the person made in Files and, once kept, tell the Agent's frames. Answers whether it was kept; never rejects. */
export async function keepStainRename(move: { workspace: string; from: string; to: string }, deps: StainRenameDeps = {}): Promise<boolean> {
  let kept = false;
  try { kept = await (deps.keep ?? noteStainMove)(move); } catch { kept = false; }
  if (kept) { try { void (deps.tell ?? tellAgentStainMoved)({ workspace: move.workspace, from: move.from, to: move.to }); } catch { /* no frame */ } }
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
  // Round one hundred and twenty-two: an Agent view opened (or reloaded) later hears what it missed.
  const stopReady = onFrameReady((ctx) => { if (ctx.appId === AGENT_APP) void catchUpStainMoved(ctx); });
  undo = () => { stopTap(); stopReady(); };
}

/** Test hook: stop hearing renames. */
export function resetStainRenamesForTest(): void {
  undo?.();
  undo = null;
}
