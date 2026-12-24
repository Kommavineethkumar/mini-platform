// The pane-command run path, lifted out of Palette.tsx so the palette and the phone shell's one-thumb fan
// (labs.phoneshell, frame/PhoneShell.tsx) run a pane's own commands the same way, with nothing new allowed:
//
// - `ownCommands`: which of the focused pane's own commands lead, as the bar lists them with nothing typed;
// - `planRun`: what a press does with an action and its form (marks missing fields, waits for a second press, or runs);
// - `runAction`: the run itself, as the person, through the host (`api.invoke`), and what its answer says (done, waiting
//   for approval, refused); the bar's one undo and recent answers ride on it while their labs are on;
// - `undoFromToast`: the toast's Undo;
// - `confirmWhy` and `runsAsLine`: the words of the confirm step and the run row.
//
// The palette keeps its own state (the open row, its form values, its confirm step); a caller here holds the same.
// Nothing here widens what a press may do: the host still decides every run, and a risky action still waits.
import { effect } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import { recordLabUse } from "../state/labUse";
import { api, explain, HostError } from "../api/client";
import { recordAction } from "../state/usage";
import { recentItems, type PaletteItem, type UsageCounts } from "../state/rank";
import { coerceInput, type Field, type FormValues } from "../state/schema";
import { activeWorkspaceId, failToast, paletteOpen, refreshRequests, reviewRequestId, toast } from "../state/store";
import { labBar, labBarAnswers } from "../state/labSignals";
import { noteRecdoAction } from "../state/recdoStore";
import { BAR_OWN_CAP, isOwnItem } from "./palette/bar";
import { forgetBarAnswer, recordBarAnswer } from "./palette/barAnswers";
import { noteBarRename } from "./kinMoves";
import { noteProjectBarMove } from "./projectMoves";
import { noteStainBarRename } from "./stainRenames";
import { barUndo, barUndoAsk, forgetBarUndo, keepUndo, undoAction, type BarUndo } from "./palette/barUndo";
import { isRisky, riskSentence } from "./palette/barRows";
import { appUndoOf, forgetChange, keepAppChange, lineOfChange, takesBack } from "../state/launcherUndo";
import { madeNotice, sayStarts, type QuickMade } from "./palette/quickAddMade";
import { readSaid } from "./palette/readSaid";
import { showForAction } from "./showForAction";

/**
 * The focused pane's own commands that lead with nothing typed: `pool` in the order the bar ranks it (most used first,
 * then the rest), filtered to `appId`'s rows, at most `cap`. The palette takes these out of its pool to lead "In Notes".
 */
export function ownCommands(pool: readonly PaletteItem[], appId: string, cap = BAR_OWN_CAP): PaletteItem[] {
  return pool.filter((i) => isOwnItem(i, appId)).slice(0, cap);
}

/**
 * The focused pane's commands for a surface that is not the palette (the phone shell's fan): `appId`'s own actions, the
 * person's palette pins among them first (in pin order), then the rest as `ownCommands` ranks them. The same rows the bar
 * would lead with; nothing the catalog does not list.
 */
export function paneActions(actions: readonly ActionInfo[], appId: string, opts: { usage?: UsageCounts; pins?: readonly string[]; cap?: number } = {}): ActionInfo[] {
  const items: PaletteItem[] = actions.map((a) => ({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, data: a }));
  const byId = new Map(items.map((i) => [i.id, i]));
  const pinned = (opts.pins ?? []).map((id) => byId.get(id)).filter((i): i is PaletteItem => !!i && isOwnItem(i, appId));
  const taken = new Set(pinned.map((i) => i.id));
  const recent = recentItems(items, opts.usage, items.length);
  const seen = new Set(recent.map((i) => i.id));
  const pool = [...recent, ...items.filter((i) => !seen.has(i.id))].filter((i) => !taken.has(i.id));
  const cap = opts.cap ?? BAR_OWN_CAP;
  return [...pinned, ...ownCommands(pool, appId, Math.max(0, cap - pinned.length))].slice(0, cap).map((i) => i.data as ActionInfo);
}

/** What a press on an action does with what its form holds. */
export type RunPlan =
  /** A required field is empty or a value is wrong: nothing runs, these fields are marked. */
  | { kind: "errors"; errors: Record<string, string> }
  /** The action waits for the confirm step's own press, with exactly this input. */
  | { kind: "confirm"; input: Record<string, unknown> }
  /** It runs now with this input. */
  | { kind: "run"; input: Record<string, unknown> };

/**
 * Validate `values` against `fields` and decide. A pasted line always waits for the second press, even for an action
 * that never asks. With `confirmRisky` (the palette and the fan: always, SRC-06), an action that sends data out or deletes
 * waits for it too.
 */
export function planRun(a: Pick<ActionInfo, "sideEffect">, fields: Field[], values: FormValues, opts: { pasted?: boolean; confirmRisky: boolean }): RunPlan {
  const { input, errors } = coerceInput(fields, values);
  if (Object.keys(errors).length) return { kind: "errors", errors };
  if (opts.pasted) return { kind: "confirm", input };
  if (opts.confirmRisky && isRisky(a)) return { kind: "confirm", input };
  return { kind: "run", input };
}

/** The confirm step's sentence, before "Run it?": why it asks. A pasted line also says where it came from. */
export function confirmWhy(a: Pick<ActionInfo, "sideEffect" | "title" | "appName">, pasted = false): string {
  if (pasted) return `${isRisky(a) ? `${riskSentence(a)} ` : ""}This line came from outside Mini, so Mini asks before it runs.`;
  return riskSentence(a);
}

/** The quiet line beside the run button: as whom it runs, and whether a second press comes first. */
export function runsAsLine(a: Pick<ActionInfo, "sideEffect">, opts: { pasted?: boolean; confirmRisky: boolean }): string {
  if (opts.pasted) return "Runs as you, after you confirm.";
  if (a.sideEffect === "none") return "Runs as you.";
  if (opts.confirmRisky && isRisky(a)) return "Runs as you, after you confirm.";
  return "Runs as you; the agent sees this action with the same limits.";
}

/**
 * The host's full row for `a`: a slim row (no input schema) picked before the full list arrived waits on `list` (the
 * one already asked for) or asks for it. Null when no app provides it any more; throws when the host cannot be asked.
 */
export async function fullAction(a: Pick<ActionInfo, "appId" | "id">, list?: Promise<ActionInfo[]> | null): Promise<ActionInfo | null> {
  const full = await (list ?? api.actions());
  return full.find((x) => x.appId === a.appId && x.id === a.id) ?? null;
}

// Switching either lab off ends this window's answer session. A pending call may still
// finish and show its toast, but re-enabling must not bring its answer into the new session.
let answerSession = 0;
effect(() => {
  if (!labBar.value || !labBarAnswers.value) {
    answerSession++;
    forgetBarAnswer();
  }
});

/** Run `a` as the person. `undoId`: this run is the bar's undo of that change, which is then used up. `asked`: the person's
 *  second press in the bar's confirm step ran it (Recipes by doing keeps such a step as one that asks again). Answers how it
 *  ended (the host's status), or undefined when the call failed. `viaBar`: the person ran it from the bar (the palette), the only
 *  run that counts as use of labs.bar, and only once the host accepted it (the phone shell and others run actions too).
 *  `said`: what the toast says once it is done, in place of the action's own words; it may name the person's things. `back`: the
 *  toast's Undo when the app's answer names none. `made`: a quick-add row ran it, so the toast says what was made, in the row's words. `takesBack`: this run is itself a way back, so it
 *  is not one more change to take back. `what`: what was pressed and on which thing, said when the app's answer has no words. */
export async function runAction(a: ActionInfo, input: Record<string, unknown>, opts: { undoId?: string; asked?: boolean; viaBar?: boolean; said?: string | ((output: unknown) => string); back?: () => unknown; made?: QuickMade; takesBack?: boolean; what?: string } = {}): Promise<string | undefined> {
  const ws = activeWorkspaceId.peek(); // where it was asked: a slow action may answer after the person has changed workspace
  let undoing = "";
  if (opts.undoId) {
    // Checked again on the press itself: the row or confirm step may have been up since before the workspace changed, or the
    // change was taken back another way. A second press while the first
    // is still on its way does nothing, so one undo never runs twice.
    if (undoRunning === opts.undoId) return undefined;
    const u = undoById(opts.undoId);
    if (!u || !undoAction(u, [a], ws, u.at)) {
      toast("That can no longer be undone from here.", { icon: "warn" });
      return undefined;
    }
    undoRunning = opts.undoId;
    undoing = lineOfChange(opts.undoId) ?? u.from;
  }
  try {
    // Before the call, so the person sees the app at once and its page there is the one that answers.
    if (opts.viaBar && !opts.undoId) showForAction(a);
    const session = opts.viaBar && labBar.peek() && labBarAnswers.peek() ? answerSession : null;
    sayStarts(opts.made);
    const r = await api.invoke({ action: a.id, input });
    // An undo the person pressed is used up once it ran or waits for approval: it is never offered twice.
    if (opts.undoId && (r.status === "ok" || r.status === "pending")) { forgetBarUndo(opts.undoId); forgetChange(opts.undoId); }
    if (opts.viaBar && !opts.undoId && (r.status === "ok" || r.status === "pending")) recordLabUse("bar");
    recordAction(a.appId, a.id); // AK10: a count on this device, nothing else
    // Recipes by doing (labs.recdo): kept only while the person is recording, and never a password, card or code field.
    void noteRecdoAction({ appId: a.appId, appName: a.appName, id: a.id, title: a.title, sideEffect: a.sideEffect, schema: a.input }, input, r.status, !!opts.asked);
    if (r.status === "ok") {
      // The bar keeps what it answered (labs.bar), in this window's memory only, to list over that app's pane.
      if (session === answerSession && labBar.peek() && labBarAnswers.peek()) recordBarAnswer(a, input, r.output, ws);
      // Kin (labs, round ninety): a rename Files answered here, the bar's Undo of one included, reaches the Editor too.
      noteBarRename(a, r.output, ws);
      // Projects (labs): what points at a file the bar renamed or moved, its Undo included, goes along.
      noteProjectBarMove(a, r.output, ws);
      // Stain (labs, round one hundred and ten): the same rename, kept so What Stain kept opens a renamed file where it is now.
      noteStainBarRename(a, r.output, ws);
      const made = opts.made ? madeNotice(opts.made, r.output) : null;
      const said = typeof opts.said === "function" ? opts.said(r.output) : opts.said;
      const read = made || said !== undefined || undoing || opts.what ? null : readSaid(a, input, r.output);
      const msg = made ? made.text : read ? read.text : said ?? (hasMessage(r.output) ? r.output.message : undoing ? `Taken back: ${undoing}.` : opts.what ? `${opts.what}.` : `${a.title}: done.`);
      // A change the app can take back keeps its undo in this window's memory, for the toast and for "undo" typed in the
      // launcher (state/launcherUndo.ts); the bar (labs.bar) lists the newest for 10 minutes. Only the person's press runs it.
      // A way back that came with the press says better what it did, so the app's own stands in for it only in the bar.
      const wayBack = !!opts.undoId || !!opts.takesBack;
      const kept = labBar.peek() || (!opts.back && !wayBack) ? keepUndo(null, a, r.output, { workspace: ws, now: Date.now(), id: `app-${++undoSeq}` }) : null;
      if (kept && labBar.peek()) barUndo.value = kept;
      const own = made ? made.line ?? made.text : opts.said !== undefined || hasMessage(r.output) ? msg : opts.what ?? a.title;
      if (kept && !wayBack) keepAppChange(own, kept);
      const back = kept ? () => void undoFromToast(kept) : opts.back && (wayBack ? () => void opts.back?.() : takesBack(own, opts.back, { appId: a.appId, workspace: ws }));
      const told = { icon: "check", ...(opts.said !== undefined || opts.what || made ? { private: true } : {}) };
      const open = made?.more.action && made.more.onAction && !made.more.undo ? { second: { label: made.more.action, run: () => void made.more.onAction?.() } } : {};
      if (back) toast(msg, { ...told, action: "Undo", undo: true, onAction: back, ...open });
      else if (made?.more.undo && made.more.onAction) toast(msg, { ...made.more, onAction: takesBack(own, made.more.onAction, { appId: a.appId, workspace: ws }) });
      else if (read) toast(msg, read.more);
      else toast(msg, made ? { ...made.more, onAction: () => void made.more.onAction?.() } : told);
    } else if (r.status === "pending") {
      void refreshRequests().catch(() => {});
      toast(`${a.title} is waiting for approval.`, { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = r.request; } });
    } else {
      toast(r.error?.message ?? "That action was denied.", { icon: "warn" });
    }
    return r.status;
  } catch (e) {
    // An app answering "not now" (nothing to pause, open a tab first) is a conflict: its sentence is a plain notice, not a fault.
    if (e instanceof HostError && e.code === "conflict") toast(explain(e), { icon: "info" });
    else failToast(e);
    return undefined;
  }
  finally { if (opts.undoId && undoRunning === opts.undoId) undoRunning = null; }
}
/** The undo whose run has been sent and not yet answered, so a quick second press is not a second run. */
let undoRunning: string | null = null;
let undoSeq = 0;
/** The undo of that id, while it can still be run: the bar's newest, or one in the launcher's list of changes. */
const undoById = (id: string): BarUndo | null => { const newest = barUndo.peek(); return newest?.id === id ? newest : appUndoOf(id); };
const hasMessage = (out: unknown): out is { message: string } => !!out && typeof out === "object" && typeof (out as { message?: unknown }).message === "string";

/** The toast's Undo: an undo that changes only Mini runs on this press; one that deletes opens the bar on its confirm step. */
export async function undoFromToast(u: BarUndo) {
  try {
    const a = undoAction(undoById(u.id), await api.actions(), activeWorkspaceId.peek(), u.at);
    if (!a) { toast("That can no longer be undone from here.", { icon: "warn" }); return; }
    if (isRisky(a)) { barUndoAsk.value = u.id; paletteOpen.value = true; return; }
    await runAction(a, u.input, { undoId: u.id });
  } catch (e) { failToast(e); }
}
