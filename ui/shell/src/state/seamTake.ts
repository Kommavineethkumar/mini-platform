// Living seams, a living source (round twenty-one; docs/design/mini-vision/shell.html#living-seams: "It is a live channel").
// A paste or drop between panes used to be a one-time copy: once it landed, the seam could only say it happened, go back
// to where it came from, or take it back out. Now an app that watches what it lifted (Notes, `mini.seam.source`) says when
// that passage changes there (`seam.changed { source }`, the token only). The crossings that carried it are marked in the
// log (`changed`, seamsSession.ts), the seam's ledger says "Changed where it came from", and when the app it went into
// can swap it (it gave a landing) the row offers "Take the change".
//
// Nothing moves without the person's press of that button. Then, and only then, the shell asks the source pane for the
// passage as it is now (`seam.source { source }`) and hands it straight to the pane it went into (`seam.update { landing,
// text }`), which swaps what landed for it only while that is still as it landed. The words live in a local variable for
// that one press: never in the log, never kept, never sent to any other pane. Both panes must still show the apps the
// crossing names. Nothing runs with the lab (`labs.seams`) off.
import { SEAM_SOURCE, SEAM_TAKE_MAX, SEAM_UPDATE } from "@mini/types/seam";
import { callFrame, frameById } from "../frame/bridge";
import { announce } from "./announce";
import type { FrameCommandReply } from "./bridgeMsg";
import { labSeams } from "./labs";
import { markChangeTaken, markSourceChanged } from "./seamsSession";

/** How long each app has to answer. */
export const SEAM_TAKE_TIMEOUT_MS = 5000;

export interface SeamTakeDeps {
  /** Send pane `item` a command, only while it still shows `app`; `{ error: { code: "gone" } }` otherwise. */
  call: (item: string, app: string, name: string, args: unknown) => Promise<FrameCommandReply>;
}

export const seamTakeDeps: SeamTakeDeps = {
  call: (item, app, name, args) => {
    const ctx = frameById(item);
    return ctx?.ready && ctx.appId === app
      ? callFrame(ctx, name, args, SEAM_TAKE_TIMEOUT_MS)
      : Promise.resolve({ error: { code: "gone", message: "That pane is not showing it now." } });
  },
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const reasonOf = (o: unknown): string => (isRecord(o) && typeof o.reason === "string" ? o.reason.trim().slice(0, 140) : "");

/** One crossing to take the change into: the panes (layout item ids) and apps on each side, and the two tokens. */
export interface TakeRow { source: string; sourceApp: string; lift: string; target: string; targetApp: string; landing: string }

/** Takes waiting for their panes' answers, by `target|landing`, so a second press does not send a second one. */
const pending = new Set<string>();

/**
 * The person pressed "Take the change" on a crossing whose source changed. Asks the source pane for the passage as it is
 * now and hands it to the pane it went into. Call only from that press. Resolves to `{ ok: true }` once the receiving app
 * swapped it (the crossing is then no longer marked changed), or `{ ok: false, note }` with words for the ledger.
 */
export async function takeChange(row: TakeRow, names: { from: string; to: string }, deps: SeamTakeDeps = seamTakeDeps): Promise<{ ok: true } | { ok: false; note: string }> {
  if (!labSeams.peek()) return { ok: false, note: "“Remember what moved between panes” is off." };
  const key = `${row.target}|${row.landing}`;
  if (pending.has(key)) return { ok: false, note: `Still waiting for ${names.to}.` };
  pending.add(key);
  try {
    const got = await deps.call(row.source, row.sourceApp, SEAM_SOURCE, { source: row.lift });
    if (got.error?.code === "gone") return { ok: false, note: `${names.from} is no longer open in that pane.` };
    if (got.error?.code === "timeout") return { ok: false, note: `${names.from} did not answer in time.` };
    if (got.error) return { ok: false, note: `${names.from} in that pane can't give the change.` };
    const o = got.output;
    if (!isRecord(o) || o.ok !== true || typeof o.text !== "string") return { ok: false, note: reasonOf(o) || `${names.from} could not give the change.` };
    if (o.text.length > SEAM_TAKE_MAX) return { ok: false, note: "That passage is too long to carry." };
    if (!labSeams.peek()) return { ok: false, note: "“Remember what moved between panes” is off." };
    const put = await deps.call(row.target, row.targetApp, SEAM_UPDATE, { landing: row.landing, text: o.text });
    if (put.error?.code === "gone") return { ok: false, note: `${names.to} is no longer open in that pane.` };
    if (put.error?.code === "timeout") return { ok: false, note: `${names.to} did not answer in time.` };
    if (put.error) return { ok: false, note: `${names.to} in this pane can't take a change.` };
    if (!isRecord(put.output) || put.output.ok !== true) return { ok: false, note: reasonOf(put.output) || `${names.to} could not take the change.` };
    markChangeTaken(row.target, row.landing);
    return { ok: true };
  } finally {
    pending.delete(key);
  }
}

/**
 * Pane `item` (showing `appName`) said that what it lifted under `source` changed there (`seam.changed`). Marks the
 * crossings that carried it and, the first time, says so to screen readers. True when one was newly marked.
 */
export function sourceChanged(item: string, source: string, appName: string): boolean {
  const n = markSourceChanged(item, source);
  if (n) announce(`Something that crossed from ${appName} changed there since.`);
  return n > 0;
}
