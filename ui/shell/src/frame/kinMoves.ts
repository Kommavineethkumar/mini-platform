// Kin (labs, round eighty-three): the Editor's maker and Copy links follow a file the person renamed in Files. The Editor
// keeps which Agent chat made a file and which file a Copy came from by workspace path, in storage only the Editor reads
// (apps/editor/src/place.ts), and Files may neither write there nor call the Editor. So after a rename the person made in
// Files' own Rename dialog, Files posts `files.moved {from, to}` (apps/files/src/kinMoved.ts), and the shell says
// `kin.moved {workspace, from, to}` to one ready Editor frame of the workspace Files' frame is in, so the records move once
// (apps/editor/src/kinMoves.ts). With no such Editor frame, it keeps the move until one gets ready, at most
// MAX_PENDING_MOVES, in this window's memory only.
//
// It is read only from a Files frame and only while Kin is on; the workspace is the Files frame's own, never the message's.
// It carries two paths the Editor could read in its own folder, so the Editor can do nothing it could not do before: no
// permission changes, nothing is read, written or opened, and nothing leaves Mini. With Kin off nothing is passed on and
// what was kept is dropped.
import { effect } from "@preact/signals";
import { labKin } from "../state/labSignals";
import { framesOf, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";

/** The Files app (its manifest id): the only sender. */
export const FILES_APP = "dev.mini.files";
/** The Editor app (its manifest id): the only receiver. */
export const EDITOR_APP = "dev.mini.editor";
/** The command the Editor listens for (apps/editor/src/kinMoves.ts `KIN_MOVED_COMMAND`). */
export const KIN_MOVED_COMMAND = "kin.moved";
/** Moves kept while no Editor frame of their workspace is ready (the oldest goes first). */
export const MAX_PENDING_MOVES = 50;

export interface KinMove { workspace: string; from: string; to: string }

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";
const message = (m: KinMove) => ({ type: "command", name: KIN_MOVED_COMMAND, args: { workspace: m.workspace, from: m.from, to: m.to } });

let pending: KinMove[] = [];
let undo: (() => void) | null = null;

/** One ready Editor frame of `workspace` (the first), or undefined. One frame only, so the records move once. */
const editorIn = (workspace: string): FrameCtx | undefined => framesOf(EDITOR_APP).find((c) => c.ready && workspaceOf(c) === workspace);

/** Pass a move to an Editor of its workspace, or keep it until one is ready. */
function pass(move: KinMove): void {
  const editor = editorIn(move.workspace);
  if (editor) { post(editor, message(move)); return; }
  pending = [...pending, move].slice(-MAX_PENDING_MOVES);
}

/** Pass the person's renames in Files on to the Editor while Kin is on. Idempotent. Main window only. */
export function wireKinMoves(): void {
  if (undo) return;
  const stopOff = effect(() => { if (!labKin.value) pending = []; });
  const stopTap = tapFrameMessages((ctx, msg) => {
    if (msg.type !== "files.moved" || ctx.appId !== FILES_APP || !labKin.peek()) return;
    pass({ workspace: workspaceOf(ctx), from: msg.from, to: msg.to });
  });
  // A new Editor document (a first load or a reload) hears what was kept for its workspace, oldest first.
  const stopReady = onFrameReady((ctx) => {
    if (ctx.appId !== EDITOR_APP || !pending.length) return;
    if (!labKin.peek()) { pending = []; return; }
    const ws = workspaceOf(ctx);
    const mine = pending.filter((m) => m.workspace === ws);
    if (!mine.length) return;
    pending = pending.filter((m) => m.workspace !== ws);
    for (const m of mine) post(ctx, message(m));
  });
  undo = () => { stopOff(); stopTap(); stopReady(); };
}

/** Test hook: the moves kept for an Editor that is not ready yet. */
export const pendingMovesForTest = (): readonly KinMove[] => pending;

/** Test hook: stop passing moves on and forget what was kept. */
export function resetKinMovesForTest(): void {
  undo?.();
  undo = null;
  pending = [];
}
