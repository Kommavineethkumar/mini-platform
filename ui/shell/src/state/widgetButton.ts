// Pressing a button a widget drew (`WidgetData.actions`, `items[].action`, `add`), wherever the shell draws it: the sidebar, the
// top bar's card and the menu bar. One path, so one set of checks: only an action the widget's own app declared runs, as the person,
// with the usual approvals. The surfaces differ only in how they say what happened.
import { doneWithNext } from "@mini/kit";
import type { Context, WidgetAction } from "@mini/types";
import { api, explain, HostError, type ShellApp } from "../api/client";
import { undoOf } from "../frame/palette/barUndo";
import { sameContext } from "./contextSwitch";
import { activeContext, appById, failToast, toast } from "./store";
import { recordWidgetUse } from "./usage";
import { buttonAllowed } from "./widgetsModel";

const UNDECLARED = "That button runs an action its app does not declare, so Mini did not run it.";
const GONE = "That app is not in Mini any more.";
/** The most of a button's `done` that is said (docs/CONTRACT.md § 3.7). */
const DONE_MAX = 80;

/** `undo`: the action that takes it back, when the button names one or the action answered with one. */
export type ButtonPress = { status: "done"; undo?: NonNullable<WidgetAction["undo"]>; /** What the action answered, where it says when this comes again. */ output?: unknown } | { status: "pending" } | { status: "refused"; why: string };

/**
 * Where a button was pressed: what takes it back runs there too, whatever workspace is in front by then, as an app's changes are kept
 * for each workspace. The app is held with it, since the workspace in front may not have it.
 */
export interface PressedAt { context: Context; app?: ShellApp }
export function pressedAt(appId: string): PressedAt | undefined {
  const context = activeContext.peek();
  return context && { context, app: appById.peek().get(appId) };
}
/** That is still the place in front. With no place known there is only one. */
export const stillAt = (at: PressedAt | undefined): boolean => !at || sameContext(at.context, activeContext.peek());
/** The app as it is now, so one that was removed meanwhile is gone; away from there, as it was. */
const appAt = (appId: string, at: PressedAt | undefined): ShellApp | undefined => (at && !stillAt(at) ? at.app : appById.peek().get(appId));

/**
 * What takes a press back: what the action answered (`undo: {action, input}`, docs/CONTRACT.md "Undo from the bar"), which knows what
 * was there, else the button's own `undo`, written when the card was drawn. An answer is held to the same app: only an action it
 * declares, and never one that sends something out of Mini. `undo: null` says that nothing changed, so there is nothing to take back.
 */
export function undoFor(appId: string, action: Pick<WidgetAction, "undo">, output: unknown, at?: PressedAt): WidgetAction["undo"] {
  if (output && typeof output === "object" && (output as { undo?: unknown }).undo === null) return undefined;
  const u = undoOf(output);
  const def = u && appAt(appId, at)?.manifest.actions?.find((a) => a.id === u.action);
  return u && def && def.sideEffect !== "external" ? { id: u.action, input: u.input } : action.undo;
}

/** Run it and say how it ended. Rejects when the host could not be asked or the action failed. `at`: there, for what follows an earlier press. */
export async function pressWidgetButton(appId: string, action: Pick<WidgetAction, "id" | "input" | "undo">, at?: PressedAt): Promise<ButtonPress> {
  const from = at ?? pressedAt(appId), app = appAt(appId, from);
  if (!buttonAllowed(app, action.id)) return { status: "refused", why: app ? UNDECLARED : GONE };
  const r = await api.invoke({ action: action.id, input: action.input, ...(at ? { context: at.context } : {}) });
  if (r.status === "denied") return { status: "refused", why: r.error.message };
  // A button that ran (or waits for approval) is a use of the widget (Apps that grow counts it on this device; nothing is sent).
  recordWidgetUse(appId);
  if (r.status === "pending") return { status: "pending" };
  const undo = undoFor(appId, action, r.output, from);
  const next = !!r.output && typeof r.output === "object" && "next" in r.output;
  return { status: "done", ...(undo ? { undo } : {}), ...(next ? { output: r.output } : {}) };
}

/** Says what a button did, with what takes it back when the button names that. */
export type SayDone = (text: string, undo?: () => void) => void;
export const sayInNotice: SayDone = (text, undo) => { toast(text, { icon: "check", private: true, ...(undo ? { undo: true, action: "Undo", onAction: undo } : {}) }); };

/** A button of a live entry ran (CONTRACT § 3.11): say it, with Undo, when its action answered with what takes it back. `at`: where, when that was a moment ago. */
export function offerUndo(appId: string, text: string, output: unknown, at = pressedAt(appId)): void {
  const back = undoFor(appId, {}, output, at);
  if (back) sayInNotice(text, () => { void runWidgetButton(appId, { ...back, label: "Undo" }, () => {}, sayInNotice, at); });
}

/**
 * Press a button in the main window. Answers whether it ran. A button that says what it did (`done`) says it once it worked, with
 * Undo when the button or the action's answer names one, in a notice or wherever `say` puts it; anything that went wrong is a notice.
 */
export async function runWidgetButton(appId: string, action: WidgetAction, refresh: () => void, say: SayDone = sayInNotice, at?: PressedAt): Promise<boolean> {
  const from = at ?? pressedAt(appId);
  try {
    const r = await pressWidgetButton(appId, action, at);
    if (r.status === "refused") { toast(r.why, { icon: "warn" }); return false; }
    if (r.status === "pending") { toast("Waiting for your approval in Requests."); return true; }
    refresh();
    const back = r.undo;
    if (action.done) say(doneWithNext(action.done.slice(0, DONE_MAX), r.output), back ? () => { void runWidgetButton(appId, { ...back, label: "Undo" }, refresh, say, from); } : undefined);
    return true;
  } catch (e) { failToast(e); return false; }
}

/**
 * Add several things at once: a list pasted into a widget's box (the kit's widgetAddBox.tsx), one after the other so that they keep their
 * order and an app that saves one thing at a time is never asked for two. Answers for each why it was not done, or null; the box says
 * that beside the words, so a notice only counts what was done. One Undo takes all of them back, the last first.
 */
export async function runWidgetMany(appId: string, list: readonly WidgetAction[], refresh: () => void, say: SayDone = sayInNotice): Promise<(string | null)[]> {
  const why: (string | null)[] = [], back: NonNullable<WidgetAction["undo"]>[] = [];
  // All of them go where the first one went, also when another workspace comes to the front meanwhile.
  const at = pressedAt(appId);
  let added = 0, waiting = 0, away = "";
  for (const a of list) {
    // The host itself did not answer: it will not for the next one either.
    if (away) { why.push(away); continue; }
    try {
      const r = await pressWidgetButton(appId, a, at);
      if (r.status === "refused") { why.push(r.why); continue; }
      why.push(null);
      if (r.status === "pending") { waiting++; continue; }
      added++;
      if (r.undo) back.push(r.undo);
    } catch (e) {
      why.push(explain(e));
      if (!(e instanceof HostError)) away = explain(e);
    }
  }
  if (waiting) toast(`${waiting} waiting for your approval in Requests.`);
  if (!added) return why;
  refresh();
  // An Undo that left some of them would not be one.
  say(`${added} added`, back.length === added ? () => { void takeBack(appId, back, refresh, at); } : undefined);
  return why;
}

async function takeBack(appId: string, back: readonly NonNullable<WidgetAction["undo"]>[], refresh: () => void, at?: PressedAt): Promise<void> {
  let left = 0;
  for (const u of [...back].reverse()) {
    try { if ((await pressWidgetButton(appId, u, at)).status !== "done") left++; } catch { left++; }
  }
  refresh();
  if (left) toast(left === back.length ? "They could not be taken back." : `${left} of ${back.length} could not be taken back.`, { icon: "warn" });
}
