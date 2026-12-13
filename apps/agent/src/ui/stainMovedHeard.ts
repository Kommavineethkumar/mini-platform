// Stain (labs, round one hundred and thirteen; round one hundred and ten's gap). The memory sheet's Opens name the files the
// agent put a page's value into, as the Agent kept them when it wrote. A file the person renamed in Files since was still
// named, and opened, at its old path: Mini's window heard the rename (ui/shell/src/state/stainMoves.ts), the Agent did not.
// Now, once the window kept such a rename (only with the Stain switch on), it tells the Agent's frames open in that window
// `command labs.stain.moved {from, path, workspace}`: two workspace paths and the workspace, nothing else
// (ui/shell/src/frame/stainRenames.ts). A command reaches an app only from Mini's own window (the SDK reads `command` only from
// its parent), so no other app can send it. The view then follows the rename in its own storage with the same rule a run's own
// rename uses (core/stain-carry.ts `moveCarriedIn`, `renameSpots`): only the kept files' paths change, in that workspace only.
// Nothing is read, written elsewhere, sent or opened, and with the lab off nothing changes.
//
// Round one hundred and twenty-two: a view that gets ready later is told, at once, the kept renames of its workspace that no
// Agent view in that window was told yet, oldest first, in the same command. The view listens before anything awaits
// (src/main.tsx), and following a rename twice changes nothing the second time (`renameSpots`).
//
// Round one hundred and twenty-five: the window now sends the command with an id and waits for an answer, and marks a rename
// told only once a view answered that it followed it. A view with a chat controller answers it (`answerStainMoved`):
// `{followed: true}` once it followed the rename in its own storage with the lab on, `{followed: false}` otherwise (a malformed
// rename, the lab off, storage that failed). A view without one (Stream, a task plan or proposal card, the hand-off preview)
// does not handle the command, the SDK answers `not_found`, and the window keeps the rename for the next view. The answer
// carries nothing else.
import { workspacePath } from "../core/stain-carry";

/** The command Mini's window sends (ui/shell/src/frame/stainRenames.ts `STAIN_MOVED_COMMAND`). */
export const STAIN_MOVED_COMMAND = "labs.stain.moved";

/** A rename the person made in Files, as the window told it: `from` became `to` in `workspace`. */
export interface StainMoved { workspace: string; from: string; to: string }

const workspaceOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096 && !/[\p{Cc}]/u.test(v);
/** A path relative to the workspace, exactly as the Agent keeps one (no leading slash, drive, `..`, empty part or control). */
const pathOk = (v: unknown): v is string => typeof v === "string" && workspacePath(v) === v;

/** The rename the command's args carry, read defensively (only `from`, `path` and `workspace`); undefined for anything else. Pure. */
export function stainMovedOf(args: unknown): StainMoved | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const { from, path, workspace } = args as { from?: unknown; path?: unknown; workspace?: unknown };
  if (!workspaceOk(workspace) || !pathOk(from) || !pathOk(path) || from === path) return undefined;
  return { workspace, from, to: path };
}

/** Follow Mini's window's `labs.stain.moved` command: `apply` gets each well-formed rename. Returns a function that stops it. */
export function watchStainMoved(
  m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void },
  apply: (move: StainMoved) => void,
): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== STAIN_MOVED_COMMAND) return;
    const move = stainMovedOf(cmd.args);
    if (move) apply(move);
  });
}

/** Round one hundred and twenty-five: what a view answers the window's `labs.stain.moved`. */
export interface StainMovedAnswer { followed: boolean }

/**
 * Answer Mini's window's `labs.stain.moved` command: `follow` gets each well-formed rename and resolves whether this view
 * followed it; the answer is `{followed}` and nothing else (false for anything malformed, or when `follow` fails). Returns a
 * function that stops it.
 */
export function answerStainMoved(
  m: { handle(name: string, fn: (input: unknown) => Promise<StainMovedAnswer>): () => void },
  follow: (move: StainMoved) => Promise<boolean>,
): () => void {
  return m.handle(STAIN_MOVED_COMMAND, async (args) => {
    const move = stainMovedOf(args);
    if (!move) return { followed: false };
    try { return { followed: (await follow(move)) === true }; } catch { return { followed: false }; }
  });
}
