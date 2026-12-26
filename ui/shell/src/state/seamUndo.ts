// Living seams, Undo one item (docs/design/mini-vision/shell.html#living-seams: "click the seam, see what moved, undo one
// item"). When the app a paste or drop went into said it can take it back out, it named where it put it with a landing
// token (`seam.crossed` `landing`, ids only). The seam's ledger then shows Undo on that crossing, and only the person's
// press of it sends that one pane the command `seam.undo { landing }`. The app answers `{ ok: true }` once it took it out,
// or `{ ok: false, reason }` (it was changed since, the note is not open, ...), which the ledger shows beside the row.
//
// The shell never has what crossed: the app keeps it, in its own memory, and only the token goes back and forth. Nothing
// here runs without the press, nothing goes to any pane but the one the crossing went into, and nothing runs with the
// lab (`labs.seams`) off. No manifest declares `seam.undo`, so the host never routes it: only the shell sends it.
import { SEAM_UNDO } from "@mini/types/seam";
import { callFrame, frameById } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { replyOutcome } from "./cables";
import { labSeams } from "./labs";
import { markSeamUndone } from "./seamsSession";

/** How long the receiving app has to answer. */
export const SEAM_UNDO_TIMEOUT_MS = 5000;

export interface SeamUndoDeps {
  call: (item: string, name: string, args: unknown) => Promise<FrameCommandReply>;
}

export const seamUndoDeps: SeamUndoDeps = {
  call: (item, name, args) => {
    const ctx = frameById(item);
    return ctx?.ready ? callFrame(ctx, name, args, SEAM_UNDO_TIMEOUT_MS) : Promise.resolve({ error: { code: "gone", message: "That pane is not open now." } });
  },
};

/** Undos waiting for their pane's answer, by `item|landing`, so a second press does not send a second one. */
const pending = new Set<string>();

/**
 * Ask the pane `target` to take back out what landed at `landing`. Call only from the person's press of Undo. Resolves to
 * `{ ok: true }` once that app took it out (the crossing is then marked undone in the log), or `{ ok: false, note }` with
 * words for the ledger.
 */
export async function undoCrossing(row: { target: string; landing: string }, appName: string, deps: SeamUndoDeps = seamUndoDeps): Promise<{ ok: true } | { ok: false; note: string }> {
  if (!labSeams.peek()) return { ok: false, note: "“Remember what moved between panes” is off." };
  const key = `${row.target}|${row.landing}`;
  if (pending.has(key)) return { ok: false, note: `Still waiting for ${appName}.` };
  pending.add(key);
  try {
    const reply = await deps.call(row.target, SEAM_UNDO, { landing: row.landing });
    if (reply.error?.code === "gone") return { ok: false, note: `${appName} is no longer open in that pane.` };
    const out = replyOutcome(reply, appName, true);
    if (out.ok) markSeamUndone(row.target, row.landing);
    return out;
  } finally {
    pending.delete(key);
  }
}
