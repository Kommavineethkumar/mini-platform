// Replay (labs, app setting `labsReplay`): show a Capital take-back in Capital. The hub (agent.html#replay) has Replay
// "watch your files, notes, mail and calendar return" and, in a split, "sit next to the real app and ghost the changes
// onto it". Files have Show over the code (the Editor), notes have Show over the note (Notes). A planned hour is what
// Schedule shows on the calendar, and Capital answers each change with its own way back (apps/capital/src/undo.ts): take
// a record it made off again (`capital.hour.delete.v1`, `capital.backlog.delete.v1`) or put a record back as it was
// (`capital.hour.restore.v1`, `capital.backlog.restore.v1`).
//
// This only builds what to ask Capital to draw: the view params `{ rewindLook }` with the record's kind and id, the edit
// time and workspace the way back was made for, the step's title and turn, and, for a put-back, the record as Capital's
// own answer named it (Capital's own data going back to Capital; nothing leaves Mini). Opening Capital with them changes
// nothing; Capital only draws, and checks the record as it would before putting it back. Taking the step back stays on
// Replay's own two presses with Undo. Pure.
import type { StepInverse } from "./replay-inverse";

export const CAPITAL_APP_ID = "dev.mini.capital";

/** What Capital reads from its view params (apps/capital/src/rewindLook.ts). */
export interface CapitalLookParams {
  rewindLook: {
    /** `hour`: a planned hour (the calendar); `item`: a backlog item. */
    record: "hour" | "item";
    /** `remove`: the take-back takes the record off; `restore`: it puts the record back as it was. */
    kind: "remove" | "restore";
    id: string;
    /** The record's edit time the way back was made for; absent when a deleted record would be put back. */
    expectedUpdatedAt?: string;
    /** The workspace the change was made in. */
    workspace?: string;
    /** For `restore`: the record as it would come back. */
    row?: Record<string, unknown>;
    step: string;
    turn: number;
  };
}

const ID = /^[A-Za-z0-9._-]{1,120}$/;
/** As Capital's own ways back: at most 8 KB of JSON. */
const MAX = 8 * 1024;
const WAY = /^capital\.(hour|backlog)\.(delete|restore)\.v1$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The view params that let Capital draw taking `scope`'s step back, or undefined when the way back is not one Capital
 * can draw: only Capital's own take-off or put-back of an hour or a backlog item, with a plain id.
 */
export function capitalLookOf(scope: Pick<StepInverse, "step" | "hint">): CapitalLookParams | undefined {
  if (scope.step.app !== "capital") return undefined;
  const m = WAY.exec(scope.hint.action);
  if (!m) return undefined;
  const record = m[1] === "hour" ? "hour" : "item";
  const input = scope.hint.input;
  const at = input.expectedUpdatedAt;
  if (at !== undefined && typeof at !== "string") return undefined;
  const ws = input.expectedWorkspace;
  if (ws !== undefined && typeof ws !== "string") return undefined;
  const base = { record, step: scope.step.title, turn: scope.step.turn, ...(at !== undefined ? { expectedUpdatedAt: at } : {}), ...(ws !== undefined ? { workspace: ws } : {}) } as const;
  if (m[2] === "delete") {
    // A take-off is always guarded by the edit time it was made for.
    if (typeof input.id !== "string" || !ID.test(input.id) || at === undefined) return undefined;
    return { rewindLook: { ...base, kind: "remove", id: input.id } };
  }
  const row = input[record];
  if (!isObj(row) || typeof row.id !== "string" || !ID.test(row.id)) return undefined;
  let size: number;
  try { size = new TextEncoder().encode(JSON.stringify(row)).length; } catch { return undefined; }
  if (size > MAX) return undefined;
  return { rewindLook: { ...base, kind: "restore", id: row.id, row } };
}

/** What the person is told after the press. Capital may still say it can't draw it (changed since, another workspace). */
export const CAPITAL_LOOK_SENT = "Asked Capital to show it beside the chat. It only shows; nothing changes there.";
