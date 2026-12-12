// Kin (labs, round eighty-three): the Editor's maker and Copy links follow a file the person renamed in Files. The Editor
// keeps which Agent chat made a file and which file a Copy came from by workspace path, in storage only the Editor reads
// (apps/editor/src/place.ts), and Files may neither write there nor call the Editor. So after a rename the person made in
// Files' own Rename dialog, Files posts `files.moved {from, to}` (apps/files/src/kinMoved.ts), and the shell says
// `kin.moved {workspace, from, to}` to one ready Editor frame of the workspace Files' frame is in, so the records move once
// (apps/editor/src/kinMoves.ts). With no such Editor frame, it keeps the move until one gets ready, at most
// MAX_PENDING_MOVES per workspace.
//
// It is read only from a Files frame and only while Kin is on; the workspace is the Files frame's own, never the message's.
// It carries two paths the Editor could read in its own folder, so the Editor can do nothing it could not do before: no
// permission changes, nothing is read, written or opened, and nothing leaves Mini. With Kin off nothing is passed on and
// what was kept is dropped.
//
// Round ninety: a rename run from the bar, the bar's Undo of a rename included, follows too. The shell ran Files' own
// `files.rename.v1` itself there (frame/paneRun.ts `runAction`), so the host's answer to that call names the two paths
// (`{path, from}`, from Files' worker) and the workspace is the one it was asked in (`noteBarRename`). A rename an agent or
// another app asks for through the action is not seen: its answer goes to that caller only, and the host tells the shell
// nothing but an activity row without paths. And the moves kept for an Editor that is not open yet live in this window's
// local storage (`KEPT_MOVES_KEY`), paths only, while Kin is on, so a reload of Mini's window keeps them; Kin off removes it.
import { effect } from "@preact/signals";
import { labKin, labsKnown } from "../state/labSignals";
import { movedPath } from "../state/bridgeMsg";
import { framesOf, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";

/** The Files app (its manifest id): the only sender. */
export const FILES_APP = "dev.mini.files";
/** The Editor app (its manifest id): the only receiver. */
export const EDITOR_APP = "dev.mini.editor";
/** The command the Editor listens for (apps/editor/src/kinMoves.ts `KIN_MOVED_COMMAND`). */
export const KIN_MOVED_COMMAND = "kin.moved";
/** Moves kept per workspace while no Editor frame of it is ready (the oldest goes first). */
export const MAX_PENDING_MOVES = 50;
/** Workspaces whose moves are kept at once (the one with the oldest move goes first). */
export const MAX_PENDING_WORKSPACES = 20;
/** This window's local storage key for the kept moves: `{v: 1, moves: [{workspace, from, to}]}`, paths only. */
export const KEPT_MOVES_KEY = "mini.kin.moves.v1";
/** Files' own rename action, whose answer is `{path, from}` (apps/files/src/worker.ts). */
export const FILES_RENAME_ACTION = "files.rename.v1";

export interface KinMove { workspace: string; from: string; to: string }

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";
const message = (m: KinMove) => ({ type: "command", name: KIN_MOVED_COMMAND, args: { workspace: m.workspace, from: m.from, to: m.to } });

let pending: KinMove[] = [];
let undo: (() => void) | null = null;

/** A workspace id as the shell keeps it: a non-empty string of at most 4096 characters. */
const workspaceOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096;
const moveOk = (m: unknown): m is KinMove => {
  const { workspace, from, to } = (m ?? {}) as Partial<Record<keyof KinMove, unknown>>;
  return workspaceOk(workspace) && movedPath(from) && movedPath(to) && from !== to;
};

/** `moves` with at most MAX_PENDING_MOVES per workspace and MAX_PENDING_WORKSPACES workspaces, the newest kept, in order. */
export function boundMoves(moves: readonly KinMove[]): KinMove[] {
  const count = new Map<string, number>();
  const out: KinMove[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i] as KinMove;
    const n = count.get(m.workspace) ?? 0;
    if (n >= MAX_PENDING_MOVES || (n === 0 && count.size >= MAX_PENDING_WORKSPACES)) continue;
    count.set(m.workspace, n + 1);
    out.push(m);
  }
  return out.reverse();
}

/** The moves kept in local storage, read back defensively (only the three strings of each), or none. */
export function readKeptMoves(raw: string | null): KinMove[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  const moves = (v as { v?: unknown; moves?: unknown } | null)?.moves;
  if (!v || typeof v !== "object" || (v as { v?: unknown }).v !== 1 || !Array.isArray(moves)) return [];
  return boundMoves(moves.filter(moveOk).map((m) => ({ workspace: m.workspace, from: m.from, to: m.to })));
}

/** Write what is kept to local storage, or remove the key when nothing is. Never fails (a full or private storage keeps memory only). */
function store(): void {
  try {
    if (pending.length) localStorage.setItem(KEPT_MOVES_KEY, JSON.stringify({ v: 1, moves: pending.map((m) => ({ workspace: m.workspace, from: m.from, to: m.to })) }));
    else localStorage.removeItem(KEPT_MOVES_KEY);
  } catch { /* storage unavailable */ }
}

function keep(next: KinMove[]): void {
  pending = boundMoves(next);
  store();
}

/** One ready Editor frame of `workspace` (the first), or undefined. One frame only, so the records move once. */
const editorIn = (workspace: string): FrameCtx | undefined => framesOf(EDITOR_APP).find((c) => c.ready && workspaceOf(c) === workspace);

/** Pass a move to an Editor of its workspace, or keep it until one is ready. */
function pass(move: KinMove): void {
  const editor = editorIn(move.workspace);
  if (editor) { post(editor, message(move)); return; }
  keep([...pending, move]);
}

/** Say what was kept to `ctx`, an Editor frame that got ready, for its own workspace only, oldest first. */
function deliver(ctx: FrameCtx): void {
  const ws = workspaceOf(ctx);
  const mine = pending.filter((m) => m.workspace === ws);
  if (!mine.length) return;
  keep(pending.filter((m) => m.workspace !== ws));
  for (const m of mine) post(ctx, message(m));
}

/**
 * Round ninety: the bar ran Files' `files.rename.v1` and the host answered `output` (`{path, from}`) for it, in `workspace`,
 * the one it was asked in. With Kin on, the rename is passed on as one made in Files' Rename dialog. Answers whether it was.
 * Only Files' own rename action counts; any other app or action, a failed or held call, and an answer without two different
 * workspace paths say nothing.
 */
export function noteBarRename(action: { appId: string; id: string }, output: unknown, workspace: string): boolean {
  if (!undo || action.appId !== FILES_APP || action.id !== FILES_RENAME_ACTION || !labKin.peek() || !workspaceOk(workspace)) return false;
  const { path: to, from } = (output && typeof output === "object" ? output : {}) as { path?: unknown; from?: unknown };
  if (!movedPath(from) || !movedPath(to) || from === to) return false;
  pass({ workspace, from, to });
  return true;
}

/** Pass the person's renames in Files on to the Editor while Kin is on. Idempotent. Main window only. */
export function wireKinMoves(): void {
  if (undo) return;
  // What an earlier document of this window kept (a reload), until Kin is known to be on or off.
  try { pending = readKeptMoves(localStorage.getItem(KEPT_MOVES_KEY)); } catch { pending = []; }
  const stopOff = effect(() => {
    if (!labsKnown.value) return; // the core settings are not read yet: "off" would only mean "not known"
    if (!labKin.value) { if (pending.length) pending = []; store(); return; }
    // On: an Editor already ready hears what was kept for its workspace.
    for (const c of framesOf(EDITOR_APP)) if (c.ready) deliver(c);
  });
  const stopTap = tapFrameMessages((ctx, msg) => {
    if (msg.type !== "files.moved" || ctx.appId !== FILES_APP || !labKin.peek()) return;
    pass({ workspace: workspaceOf(ctx), from: msg.from, to: msg.to });
  });
  // A new Editor document (a first load or a reload) hears what was kept for its workspace, oldest first.
  const stopReady = onFrameReady((ctx) => {
    if (ctx.appId !== EDITOR_APP || !pending.length) return;
    if (!labKin.peek()) { if (labsKnown.peek()) keep([]); return; }
    deliver(ctx);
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
