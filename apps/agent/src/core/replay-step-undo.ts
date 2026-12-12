// Replay (labs, app setting `labsReplay`): the Undo of a step-level take-back, kept with the chat. Take back this step,
// Rewind files to here and a take-back through an app each offered Undo only inside their own panel, so closing the
// world view, picking another step or reloading Mini lost it while the files stayed changed. The hub's Replay is undo as a
// scrubber; an undo that vanishes when you look away is not one. This keeps what the last such take-back needs on the
// chat (`Conversation.replayStepUndo`), like "Undo rewind" (`replayUndo`), until the next message is sent.
//
// Only references are kept: which kept snapshots to write back (by checkpoint and time, never their text), the labels
// the press put back, and the apps' own ways back that their answers named. Undo runs through the same checked paths as
// the panels: a file is written again only while it is still exactly as the take-back left it, and an app's way back is
// checked against the catalog again and runs through the host's usual path, so a rule that asks still asks. Nothing here
// runs without the person's press.
import { reapplyScopeFiles, type ReapplyResult } from "./replay";
import { runInverse, wayBack, type InverseOutcome } from "./replay-inverse";
import { undoAppTakeBacks, type AppTakeBackDone, type AppUndoRun } from "./replay-to-step-apps";
import type { AgentPlatform, Conversation, FileSnapshot, ReplayStepUndoRecord, ReplayStepUndoSnap } from "./types";
import type { UndoHint } from "./undo-hint";

export type { ReplayStepUndoRecord } from "./types";

/** What the person pressed: Take back this step, Rewind files to here, or a take-back through an app. */
export type StepUndoKind = ReplayStepUndoRecord["kind"];

/** The task id the panels use for each kind, so the toast's Undo writes under the same name as the panel's. */
export function stepUndoTask(kind: StepUndoKind, stepId: string): string {
  return kind === "step" ? `replay-step:${stepId}` : kind === "to-step" ? `replay-to-step:${stepId}` : `replay-inverse:${stepId}`;
}

/** Where each snapshot is kept: its checkpoint, and the time it was taken. Snapshots not in the chat's checkpoints are left out. */
export function snapRefs(conv: Conversation, files: readonly FileSnapshot[]): ReplayStepUndoSnap[] {
  const out: ReplayStepUndoSnap[] = [];
  for (const f of files) {
    const cp = (conv.checkpoints ?? []).find((c) => c.files.includes(f))
      ?? (conv.checkpoints ?? []).find((c) => c.files.some((x) => x.at === f.at && x.action === f.action && x.path === f.path && x.id === f.id));
    if (cp) out.push({ checkpointId: cp.id, at: f.at, action: f.action, ...(f.path ? { path: f.path } : {}), ...(f.id ? { id: f.id } : {}) });
  }
  return out;
}

/** The kept snapshots a record names, looked up again in the chat; one no longer kept is left out. */
export function resolveSnaps(conv: Conversation, refs: readonly ReplayStepUndoSnap[]): FileSnapshot[] {
  const out: FileSnapshot[] = [];
  for (const r of refs) {
    const cp = conv.checkpoints?.find((c) => c.id === r.checkpointId);
    const f = cp?.files.find((x) => x.at === r.at && x.action === r.action && (x.path ?? undefined) === r.path && (x.id ?? undefined) === r.id);
    if (f) out.push(f);
  }
  return out;
}

/** The record for a take-back that just ran, or undefined when it left nothing Undo could put back. */
export function stepUndoRecord(
  conv: Conversation,
  what:
    | { kind: "step" | "to-step"; stepId: string; title: string; turn: number; files: readonly FileSnapshot[]; changed: readonly string[]; apps?: readonly AppTakeBackDone[] }
    | { kind: "inverse"; stepId: string; title: string; turn: number; appName: string; from: string; again: UndoHint | null },
  now = Date.now(),
): ReplayStepUndoRecord | undefined {
  const base = { stepId: what.stepId, title: what.title.replace(/\s+/g, " ").trim().slice(0, 80), turn: what.turn, itemCount: conv.items.length, branchId: conv.activeBranchId ?? "", at: now };
  if (what.kind === "inverse") {
    if (!what.again) return undefined;
    return { ...base, id: `${what.kind}:${what.stepId}:${now}`, kind: "inverse", inverse: { appName: what.appName, from: what.from, again: what.again } };
  }
  const apps = (what.apps ?? []).filter((d) => d.again);
  if (!what.changed.length && !apps.length) return undefined;
  return {
    ...base, id: `${what.kind}:${what.stepId}:${now}`, kind: what.kind,
    ...(what.changed.length ? { files: snapRefs(conv, what.files), changed: [...what.changed] } : {}),
    ...(what.apps?.length ? { apps: [...what.apps] } : {}),
  };
}

/** The chat's step Undo while it still holds: nothing sent since, and the same branch shown. Pure. */
export function liveStepUndo(conv: Conversation | undefined): ReplayStepUndoRecord | undefined {
  const r = conv?.replayStepUndo;
  if (!conv || !r) return undefined;
  if (conv.items.length !== r.itemCount || (conv.activeBranchId ?? "") !== r.branchId) return undefined;
  return r;
}

// ---------------------------------------------------------------- The ladder: more than the last take-back
//
// One kept Undo meant a second take-back silently replaced the first, whose files then stayed changed with no way back
// but the panels. The hub's Replay is an undo ladder: each take-back since the last message keeps its Undo, and the note
// under the chat offers the newest one; once it ran (or its panel's Undo did), the one before it comes up. Newest first,
// because a later take-back may have written over what an earlier one left. Each Undo still writes a file only while it
// is exactly as its take-back left it, so the order is a courtesy and the check is the guard.

/** How many take-backs keep their Undo on a chat at once; the oldest beyond this is forgotten (its files stay as they are). */
export const STEP_UNDO_KEEP = 5;

const sameMoment = (r: ReplayStepUndoRecord, top: ReplayStepUndoRecord) => r.itemCount === top.itemCount && r.branchId === top.branchId;

/** The chat's step Undos that still hold, newest first: the one under the chat, then the earlier ones below it. Pure. */
export function stepUndoLadder(conv: Conversation | undefined): ReplayStepUndoRecord[] {
  const top = liveStepUndo(conv);
  if (!conv || !top) return [];
  const earlier = (conv.replayStepUndoEarlier ?? []).filter((r) => r.id !== top.id && sameMoment(r, top));
  return [top, ...earlier.reverse()];
}

/** Store a ladder (newest first) on the chat: the newest as `replayStepUndo`, the rest oldest first, capped. Mutates `c`. */
function setLadder(c: Conversation, ladder: readonly ReplayStepUndoRecord[]): void {
  const [top, ...rest] = ladder.slice(0, STEP_UNDO_KEEP);
  if (top) c.replayStepUndo = top;
  else delete c.replayStepUndo;
  if (rest.length) c.replayStepUndoEarlier = [...rest].reverse();
  else delete c.replayStepUndoEarlier;
}

/** Keep a new take-back's Undo on top of the ladder; the ones still holding move down, the oldest past the cap falls off. Mutates `c`. */
export function pushStepUndo(c: Conversation, rec: ReplayStepUndoRecord): void {
  setLadder(c, [rec, ...stepUndoLadder(c).filter((r) => r.id !== rec.id && sameMoment(r, rec))]);
}

/** Take one take-back's Undo off the ladder, wherever it is; when it was on top, the next newest comes up. Mutates `c`; false when it was not there. */
export function dropStepUndo(c: Conversation, id: string): boolean {
  const ladder = stepUndoLadder(c);
  if (!ladder.some((r) => r.id === id)) {
    if (c.replayStepUndo?.id !== id) return false;
    // A top that no longer holds (a message sent since): nothing below it holds either.
    setLadder(c, []);
    return true;
  }
  setLadder(c, ladder.filter((r) => r.id !== id));
  return true;
}

/** Forget every step Undo on the chat (the person dismissed the note). Mutates `c`; false when there was none. */
export function forgetStepUndos(c: Conversation): boolean {
  if (!c.replayStepUndo && !c.replayStepUndoEarlier) return false;
  delete c.replayStepUndo;
  delete c.replayStepUndoEarlier;
  return true;
}

/** The checkpoints a live step Undo still needs its copies from: letting go of them would leave Undo nothing to write. */
export function stepUndoHolds(conv: Conversation, checkpointId: string): boolean {
  return stepUndoLadder(conv).some((r) => r.files?.some((f) => f.checkpointId === checkpointId));
}

/** What the toast's Undo did. */
export interface StepUndoDone {
  files?: ReapplyResult;
  apps?: AppUndoRun;
  inverse?: InverseOutcome;
}

/**
 * Undo the take-back a record names, on the person's press: apps' ways back first (newest take-back last, as the panel
 * does), then the files, each only while untouched since. `stop` is asked before each app step.
 */
export async function runStepUndo(
  p: Pick<AgentPlatform, "invoke" | "store" | "listTools">,
  conv: Conversation,
  r: ReplayStepUndoRecord,
  stop: () => string | undefined = () => undefined,
): Promise<StepUndoDone> {
  if (r.kind === "inverse" && r.inverse) {
    const halt = stop();
    if (halt) return { inverse: { status: "refused", reason: halt } };
    const ok = await wayBack(p, r.inverse.from, r.inverse.again, r.inverse.appName);
    if (!ok.ok) return { inverse: { status: "refused", reason: ok.reason } };
    return { inverse: await runInverse(p, conv, { step: { id: r.stepId } as never, appName: r.inverse.appName }, r.inverse.again, "undo") };
  }
  const out: StepUndoDone = {};
  if (r.apps?.length) out.apps = await undoAppTakeBacks(p, conv, r.apps, stop);
  // Files only once every app step went back: a stop leaves the files as the take-back left them, as the panel does.
  if (r.changed?.length && !out.apps?.stopped) out.files = await reapplyScopeFiles(p, conv, resolveSnaps(conv, r.files ?? []), r.changed, stepUndoTask(r.kind, r.stepId));
  return out;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The toast's line for a live record: what was taken back. */
export function stepUndoHeadline(r: ReplayStepUndoRecord): string {
  if (r.kind === "inverse") return `Took back “${r.title}” through ${r.inverse?.appName ?? "its app"}`;
  if (r.kind === "to-step") return `Rewound to after “${r.title}”`;
  return `Took back “${r.title}”`;
}

/** The toast's second line: what Undo would put back, how many earlier take-backs wait below it, and how long it stays. */
export function stepUndoSub(r: ReplayStepUndoRecord, earlier = 0): string {
  const parts: string[] = [];
  if (r.changed?.length) parts.push(`Put back ${plural(r.changed.length, "file")}.`);
  const apps = r.apps?.filter((d) => d.again).length ?? 0;
  if (apps) parts.push(`Took back ${plural(apps, "step")} through ${apps === 1 ? "its app" : "their apps"}.`);
  if (earlier > 0) parts.push(`${plural(earlier, "earlier take-back")} can be undone after this one, newest first.`);
  parts.push("Undo stays here until you send a message, also after a reload.");
  return parts.join(" ");
}

/** What the toast's Undo did, in one line. */
export function stepUndoneLine(d: StepUndoDone | { error: string }): string {
  if ("error" in d) return d.error;
  if (d.inverse) {
    const o = d.inverse;
    return o.status === "done" ? (o.unchanged ? "Undone: the app answered that nothing needed to change." : "Undone: the step is back as the chat left it.")
      : o.status === "pending" ? "Undo waits for your OK in Requests."
      : `Not undone: ${o.reason}`;
  }
  const out: string[] = [];
  if (d.apps) {
    if (d.apps.undone.length) out.push(`Put back ${plural(d.apps.undone.length, "step")} through ${d.apps.undone.length === 1 ? "its app" : "their apps"}.`);
    for (const l of d.apps.left) out.push(`“${l.title}” in turn ${l.turn}: ${l.reason}`);
    if (d.apps.stopped) out.push(d.apps.stopped.why === "pending" ? `Undo stopped at “${d.apps.stopped.title}”: it waits for your OK in Requests. The files stay as they are.` : `Undo stopped at “${d.apps.stopped.title}”: ${d.apps.stopped.reason} The files stay as they are.`);
  }
  if (d.files) {
    if (d.files.changed.length) out.push(`Undone: ${d.files.changed.join(", ")} ${d.files.changed.length === 1 ? "is" : "are"} as the chat left ${d.files.changed.length === 1 ? "it" : "them"} again.`);
    for (const s of d.files.skipped) out.push(`${s.path}: ${s.reason}`);
    out.push(...d.files.errors);
    if (!d.files.changed.length && !d.files.skipped.length && !d.files.errors.length) out.push("Nothing was written back.");
  }
  return out.join(" ") || "Nothing was put back.";
}
