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
//
// Round two hundred and thirty-seven: the Agent's found rows follow the person's renames too. A file an Agent run wrote is
// listed under its chat by name and opens in the Editor from its row (apps/agent/src/ui/sidebar.ts), but after the person
// renamed it in Files the row kept the old name and its press said the file was gone. Now each rename passed on here is also
// told, as it is heard, to every ready Agent frame of the same workspace: `command labs.kin.moved {workspace, from, path, at}`
// (`KIN_AGENT_MOVED_COMMAND`), the two paths, the workspace and when this window heard it, nothing else. The window keeps them
// in memory only (`heardForAgent`, never on disk; at most MAX_PENDING_MOVES per workspace and MAX_PENDING_WORKSPACES), so an
// Agent frame that gets ready later, or that is shown another workspace, is told that workspace's, oldest first; the Agent
// keeps each once (apps/agent/src/ui/kinMovedHeard.ts). Only while Kin is on: off, nothing is told and what was heard is
// dropped. A reload of Mini's window forgets them.
//
// Round two hundred and sixty-seven: renames heard in another of Mini's windows, or before this window reloaded. Each window
// heard only its own Files frames and bar, so a chat open in another window kept the old name, and a reload of this window
// forgot what it had heard. Now, between browser windows (`mini serve`), each rename this window hears is also said to the
// other windows over the window bus (`RuntimeBus.kinMoved`, state/runtimeBus.ts), the same four fields, with the time this
// window heard it; and the first time an Agent frame gets ready here with Kin on (or Kin goes on with one ready), this window
// asks the others once for what they heard (`askKinMoved`), each answering this window only. What comes from another window
// joins this window's bounded memory (`heardElsewhere`: each rename once, by its workspace, paths and time, in time order) and
// is told to this window's ready Agent frames of its workspace as a rename heard here would be; it is never passed to the
// Editor (Files' own window did that) and never said on again. So a window that reloaded hears them back while any other
// window of Mini is open. Nothing is written to disk, no app but the Agent is told, and only while Kin is on in both windows:
// a window with Kin off says nothing, asks nothing, answers nothing and drops what it is told. The window uses only a bus the
// shell already made and never makes one. Not on the desktop (its IPC carries no such message), and a reload of Mini's only
// window still forgets them.
import { effect } from "@preact/signals";
import { labKin, labsKnown } from "../state/labSignals";
import { movedPath } from "../state/bridgeMsg";
import { existingRuntimeBus, setKinMovedHandlers, type KinMovedWord } from "../state/runtimeBus";
import { framesOf, onFrameContext, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";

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
/** Round two hundred and thirty-seven: the Agent app (its manifest id), told of the renames for its found rows. */
export const AGENT_APP = "dev.mini.agent";
/** The command the Agent listens for (apps/agent/src/ui/kinMovedHeard.ts `KIN_MOVED_COMMAND`). */
export const KIN_AGENT_MOVED_COMMAND = "labs.kin.moved";

export interface KinMove { workspace: string; from: string; to: string }
/** A rename as the Agent is told it: with when this window heard it (unix ms). */
export interface HeardKinMove extends KinMove { at: number }

const workspaceOf = (ctx: FrameCtx): string => ctx.context?.workspace ?? "";
const message = (m: KinMove) => ({ type: "command", name: KIN_MOVED_COMMAND, args: { workspace: m.workspace, from: m.from, to: m.to } });

let pending: KinMove[] = [];
let undo: (() => void) | null = null;
/** Round two hundred and thirty-seven: the renames heard while Kin is on, for the Agent's frames; in memory only. */
let heardForAgent: HeardKinMove[] = [];
/** The workspace each Agent frame was last told the renames of (a ready, or a `context` this window posted it). */
const agentToldIn = new WeakMap<FrameCtx, string>();
/** Round two hundred and sixty-seven: whether this document asked the other windows for their renames yet. */
let askedOthers = false;

/** A workspace id as the shell keeps it: a non-empty string of at most 4096 characters. */
const workspaceOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096;
const moveOk = (m: unknown): m is KinMove => {
  const { workspace, from, to } = (m ?? {}) as Partial<Record<keyof KinMove, unknown>>;
  return workspaceOk(workspace) && movedPath(from) && movedPath(to) && from !== to;
};

/** `moves` with at most MAX_PENDING_MOVES per workspace and MAX_PENDING_WORKSPACES workspaces, the newest kept, in order. */
export function boundMoves<T extends KinMove>(moves: readonly T[]): T[] {
  const count = new Map<string, number>();
  const out: T[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i] as T;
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

/** Round two hundred and thirty-seven: the Agent's command for a heard rename: two paths, the workspace and when. Pure. */
export const agentMovedCommand = (m: HeardKinMove) =>
  ({ type: "command", name: KIN_AGENT_MOVED_COMMAND, args: { workspace: m.workspace, from: m.from, path: m.to, at: m.at } });

/** Tell `ctx`, an Agent frame, the renames heard in `workspace`, oldest first. */
function tellAgent(ctx: FrameCtx, workspace: string): void {
  agentToldIn.set(ctx, workspace);
  for (const m of heardForAgent) if (m.workspace === workspace) post(ctx, agentMovedCommand(m));
}

/** Tell this window's ready Agent frames of `heard`'s workspace of it. */
function tellReadyAgents(heard: HeardKinMove): void {
  for (const c of framesOf(AGENT_APP)) {
    if (c.ready && (agentToldIn.get(c) ?? workspaceOf(c)) === heard.workspace) post(c, agentMovedCommand(heard));
  }
}

/** Round two hundred and thirty-seven: keep a heard rename for the Agent and tell its ready frames of that workspace now. */
function passToAgents(move: KinMove, at: number): void {
  if (!workspaceOk(move.workspace)) return;
  const heard: HeardKinMove = { workspace: move.workspace, from: move.from, to: move.to, at };
  heardForAgent = boundMoves([...heardForAgent, heard]);
  tellReadyAgents(heard);
  // Round two hundred and sixty-seven: and the other windows, for their Agent frames.
  existingRuntimeBus()?.kinMoved?.([heard]);
}

const sameHeard = (a: HeardKinMove, b: HeardKinMove): boolean => a.workspace === b.workspace && a.from === b.from && a.to === b.to && a.at === b.at;
const heardOk = (m: KinMovedWord): boolean => moveOk(m) && Number.isSafeInteger(m.at) && m.at > 0;

/**
 * Round two hundred and sixty-seven: renames another window heard (said live, or its answer to this window's ask). With Kin
 * on, each one not kept yet joins this window's memory in time order, within the same bounds, and is told to this window's
 * ready Agent frames of its workspace, oldest first. Never passed to the Editor or said on. Answers how many were new.
 */
export function heardElsewhere(moves: readonly KinMovedWord[]): number {
  if (!labKin.peek()) return 0;
  const fresh: HeardKinMove[] = [];
  for (const m of moves) {
    if (!heardOk(m)) continue;
    const heard: HeardKinMove = { workspace: m.workspace, from: m.from, to: m.to, at: m.at };
    if (!heardForAgent.some((h) => sameHeard(h, heard)) && !fresh.some((h) => sameHeard(h, heard))) fresh.push(heard);
  }
  if (!fresh.length) return 0;
  // In time order (stable), so the bound keeps the newest and frames are told the oldest first.
  heardForAgent = boundMoves([...heardForAgent, ...fresh].sort((a, b) => a.at - b.at));
  const kept = fresh.filter((h) => heardForAgent.includes(h)).sort((a, b) => a.at - b.at);
  for (const h of kept) tellReadyAgents(h);
  return kept.length;
}

/** Round two hundred and sixty-seven: another window (`from`) asked for what this one heard; answer it alone, with Kin on. */
function answerAsk(from: string): void {
  if (!labKin.peek() || !heardForAgent.length) return;
  existingRuntimeBus()?.kinMoved?.(heardForAgent, from);
}

/** Round two hundred and sixty-seven: ask the other windows once for what they heard, with Kin on and a bus already made. */
function askOthersOnce(): void {
  if (askedOthers || !labKin.peek()) return;
  const bus = existingRuntimeBus();
  if (!bus?.askKinMoved) return;
  askedOthers = true;
  bus.askKinMoved();
}

/** Pass a move to an Editor of its workspace, or keep it until one is ready; and to the Agent's frames (round 237). */
function pass(move: KinMove, at = Date.now()): void {
  passToAgents(move, at);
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
    if (!labKin.value) { if (pending.length) pending = []; heardForAgent = []; askedOthers = false; store(); return; }
    // On: an Editor already ready hears what was kept for its workspace.
    for (const c of framesOf(EDITOR_APP)) if (c.ready) deliver(c);
    // Round two hundred and sixty-seven: an Agent frame already ready may miss renames another window heard.
    if (framesOf(AGENT_APP).some((c) => c.ready)) askOthersOnce();
  });
  // Round two hundred and sixty-seven: other windows' renames and asks. Setting them reads nothing; each checks the lab.
  setKinMovedHandlers({ heard: (moves) => { heardElsewhere(moves); }, asked: answerAsk });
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
  // Round two hundred and thirty-seven: a new Agent document hears the renames of its workspace, oldest first.
  const stopAgentReady = onFrameReady((ctx) => {
    if (ctx.appId !== AGENT_APP) return;
    agentToldIn.delete(ctx);
    if (!labKin.peek()) return;
    if (heardForAgent.length) tellAgent(ctx, workspaceOf(ctx));
    // Round two hundred and sixty-seven: then, once per document, what the other windows heard (told as it comes).
    askOthersOnce();
  });
  // An Agent frame shown another workspace while it stays open hears that workspace's.
  const stopAgentContext = onFrameContext((ctx, context) => {
    if (ctx.appId !== AGENT_APP || !ctx.ready || !labKin.peek()) return;
    const workspace = context && typeof context === "object" ? (context as { workspace?: unknown }).workspace : undefined;
    if (!workspaceOk(workspace) || agentToldIn.get(ctx) === workspace) return;
    tellAgent(ctx, workspace);
  });
  undo = () => { stopOff(); stopTap(); stopReady(); stopAgentReady(); stopAgentContext(); setKinMovedHandlers(null); };
}

/** Test hook: the moves kept for an Editor that is not ready yet. */
export const pendingMovesForTest = (): readonly KinMove[] => pending;
/** Test hook (round 237): the renames kept in memory for the Agent's frames. */
export const heardForAgentForTest = (): readonly HeardKinMove[] => heardForAgent;

/** Test hook: stop passing moves on and forget what was kept. */
export function resetKinMovesForTest(): void {
  undo?.();
  undo = null;
  pending = [];
  heardForAgent = [];
  askedOthers = false;
}
