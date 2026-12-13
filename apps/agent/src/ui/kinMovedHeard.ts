// Kin (labs, round two hundred and thirty-seven; the gap rounds two hundred and nineteen to two hundred and thirty-four kept,
// "renames the person makes in Files"). A file an Agent run wrote is listed under its chat and opens in the Editor from its
// row, and since round two hundred and nineteen a rename the chat's own runs made is followed (ui/sidebar.ts `followMoves`).
// A rename the person made in Files was not: the Agent does not hear it, so the row kept the old name, and its press said the
// file was no longer in the workspace (round two hundred and thirty-one) though it was there under its new name.
//
// Mini's window already hears those renames for Kin (ui/shell/src/frame/kinMoves.ts: Files' own `files.moved` from a Files
// frame with that frame's workspace, and the answer to a `files.rename.v1` the bar ran for the person), only while Kin is on.
// Now it also tells the Agent's ready frames of that workspace `command labs.kin.moved {workspace, from, path, at}`: two
// workspace paths, the workspace and when it heard the rename, nothing else. A command reaches an app only from Mini's own
// window (the SDK reads `command` only from its parent), so no app can send it. Here the Agent keeps them in memory only
// (`KinMovesHeard`, never on disk), and the sidebar follows them as it follows its own runs' renames. Nothing is read,
// written, sent or opened, and the paths never leave the Agent: only the rows' titles (a file's name, as before) and their
// action ids go out.
import { workspacePath } from "../core/stain-carry";

/** The command Mini's window sends (ui/shell/src/frame/kinMoves.ts `KIN_AGENT_MOVED_COMMAND`). */
export const KIN_MOVED_COMMAND = "labs.kin.moved";
/** The most renames this view keeps (the oldest goes first), across workspaces. */
export const MAX_KIN_MOVED = 200;

/** A rename the person made in Files, as the window told it: `from` became `to` in `workspace`, heard at `at` (ms). */
export interface KinMoved { workspace: string; from: string; to: string; at: number }
/** The same rename, as the sidebar follows it in its own workspace. */
export type HeardMove = Pick<KinMoved, "from" | "to" | "at">;

const workspaceOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096 && !/[\p{Cc}]/u.test(v);
/** A path relative to the workspace, exactly as the Agent keeps one (no leading slash, drive, `..`, empty part or control). */
const pathOk = (v: unknown): v is string => typeof v === "string" && v.length <= 4096 && workspacePath(v) === v;

/**
 * The rename the command's args carry, read defensively (only `workspace`, `from`, `path` and `at`); undefined for anything
 * else: a path that is not relative to the workspace, the same path twice, a folder moved into itself, or a time that is not
 * a positive whole number. Pure.
 */
export function kinMovedOf(args: unknown): KinMoved | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const { workspace, from, path, at } = args as { workspace?: unknown; from?: unknown; path?: unknown; at?: unknown };
  if (!workspaceOk(workspace) || !pathOk(from) || !pathOk(path) || from === path) return undefined;
  if (path.startsWith(`${from}/`) || from.startsWith(`${path}/`)) return undefined;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0) return undefined;
  return { workspace, from, to: path, at };
}

/** The renames this view heard, in memory only, oldest first; each once however often it is told. */
export class KinMovesHeard {
  private list: KinMoved[] = [];
  private readonly subs = new Set<() => void>();

  /** Keep a rename (once); tells the listeners when it is new. Answers whether it was. */
  add(move: KinMoved): boolean {
    if (this.list.some((m) => m.workspace === move.workspace && m.from === move.from && m.to === move.to && m.at === move.at)) return false;
    // In the order heard, by time: a catch-up may tell older renames after a newer one.
    let i = this.list.length;
    while (i > 0 && (this.list[i - 1]?.at ?? 0) > move.at) i--;
    this.list.splice(i, 0, { ...move });
    if (this.list.length > MAX_KIN_MOVED) this.list.splice(0, this.list.length - MAX_KIN_MOVED);
    for (const fn of [...this.subs]) { try { fn(); } catch { /* a listener that failed */ } }
    return true;
  }

  /** The renames heard in `workspace`, oldest first. */
  of(workspace: string): HeardMove[] {
    if (!workspace) return [];
    return this.list.filter((m) => m.workspace === workspace).map(({ from, to, at }) => ({ from, to, at }));
  }

  /** Listen for a new rename. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => { this.subs.delete(fn); };
  }
}

/**
 * Hear Mini's window's `labs.kin.moved` command and keep each well-formed rename in `heard`. Listen before anything awaits
 * (src/main.tsx): a view that gets ready is told at once the renames the window heard, and the SDK keeps no command for a
 * listener that comes later. Returns the store and a function that stops it.
 */
export function watchKinMoved(
  m: { on?(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void },
  heard: KinMovesHeard = new KinMovesHeard(),
): { heard: KinMovesHeard; stop: () => void } {
  if (typeof m.on !== "function") return { heard, stop: () => {} };
  const stop = m.on("command", (cmd) => {
    if (cmd?.name !== KIN_MOVED_COMMAND) return;
    const move = kinMovedOf(cmd.args);
    if (move) heard.add(move);
  });
  return { heard, stop };
}
