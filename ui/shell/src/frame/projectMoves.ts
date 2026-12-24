// A project goes on pointing at a file the person renamed or moved (Labs: `labs.projects`; docs/design/projects.md). Files says each one
// it did for the person, an Undo too, as `files.moved {from, to}` (apps/files/src/kinMoved.ts), and Mini's bar has the answer of the
// action it ran. Related tabs hears the same (./kinMoves.ts) under its own switch; this needs only this one. The workspace is the Files
// frame's own, never the message's, and no app is told anything. A move an agent or another app asked for is not heard: its answer
// goes to that caller only.
import { movedPath } from "../state/bridgeMsg";
import { FILES_APP } from "../state/projects";
import { followFileMove } from "../state/projectsStore";
import { tapFrameMessages } from "./bridge";

const MOVES: ReadonlySet<string> = new Set(["files.rename.v1", "files.move.v1"]);

/** The bar ran `action` for the person in `workspace`, and Files answered `{path, from}`. Answers whether a project changed. */
export function noteProjectBarMove(action: { appId: string; id: string }, output: unknown, workspace: string): boolean {
  if (action.appId !== FILES_APP || !MOVES.has(action.id)) return false;
  const { path, from } = (output && typeof output === "object" ? output : {}) as { path?: unknown; from?: unknown };
  return movedPath(from) && movedPath(path) && followFileMove(workspace, from, path);
}

let wired = false;
/** Hear Files. Idempotent. */
export function wireProjectMoves(): void {
  if (wired) return;
  wired = true;
  tapFrameMessages((ctx, msg) => {
    if (msg.type === "files.moved" && ctx.appId === FILES_APP) followFileMove(ctx.context?.workspace ?? "", msg.from, msg.to);
  });
}
