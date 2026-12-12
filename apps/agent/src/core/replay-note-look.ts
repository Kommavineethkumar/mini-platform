// Replay (labs, app setting `labsReplay`): show a note's take-back over the note in Notes. The hub (agent.html#replay,
// "Open app & split panes") has the world panel "sit next to the real app and ghost the changes onto it". Files have it
// (Show over the code, in the Editor). Note edits leave no kept copy here, so Replay takes them back through Notes' own
// way back, named in the step's answer: `notes.revisions.restore.v1` (put back the version from before the edit) or
// `notes.delete.v1` (move a note the step made to Trash). Notes keeps those versions and knows the note as it is now,
// so it draws the take-back itself.
//
// This only builds what to ask for: the view params `{ noteId, rewindLook }` with ids, a time, the step's title and its
// turn, never note text. Opening Notes with them changes nothing; Notes only draws. Taking the step back stays on
// Replay's own two presses with Undo. Pure.
import type { StepInverse } from "./replay-inverse";

export const NOTES_APP_ID = "dev.mini.notes";

/** What Notes reads from its view params (apps/notes/src/rewindLook.ts). */
export interface NoteLookParams {
  noteId: string;
  rewindLook: {
    kind: "text" | "trash";
    revisionId?: string;
    expectedUpdatedAt: number;
    step: string;
    turn: number;
  };
}

const NOTE_ID = /^[a-z0-9_-]{1,80}$/i;
const REVISION_ID = /^r_[a-z0-9]+$/;

/**
 * The view params that let Notes draw taking `scope`'s step back over the note, or undefined when the way back is not one
 * Notes can draw: only Notes' own version restore or move to Trash, with a plain note id and the edit time it was made for.
 */
export function noteLookOf(scope: Pick<StepInverse, "step" | "hint">): NoteLookParams | undefined {
  if (scope.step.app !== "notes") return undefined;
  const { action, input } = scope.hint;
  const id = input.id;
  const at = input.expectedUpdatedAt;
  if (typeof id !== "string" || !NOTE_ID.test(id) || typeof at !== "number" || !Number.isFinite(at)) return undefined;
  const base = { expectedUpdatedAt: at, step: scope.step.title, turn: scope.step.turn };
  if (/^notes\.revisions\.restore\.v\d+$/.test(action)) {
    const rev = input.revisionId;
    if (typeof rev !== "string" || !REVISION_ID.test(rev)) return undefined;
    return { noteId: id, rewindLook: { kind: "text", revisionId: rev, ...base } };
  }
  if (/^notes\.delete\.v\d+$/.test(action) && input.permanent !== true) return { noteId: id, rewindLook: { kind: "trash", ...base } };
  return undefined;
}

/** What the person is told after the press. Notes may still say it can't draw it (changed since, a version gone). */
export const NOTE_LOOK_SENT = "Asked Notes to draw it over the note beside the chat. It only shows; nothing changes there.";
