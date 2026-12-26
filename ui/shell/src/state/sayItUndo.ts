// Spoken commands, Undo for 10 minutes (command.html#chips: "Undo for 10 minutes"): after a spoken plan ran, its steps
// can be taken back for ten minutes, from the bar's Done line, the command bar ("Undo what I said") or by saying "undo that". This is
// the pure part: what each step Say it ran leaves behind, which of them can be taken back, and whether a reverse may run now. The
// runtime is state/sayItStore.ts (the record, the press) and frame/sayItRun.ts (running a reverse).
//
// The reverses are Tab for the desk's (state/deskTabUndo.ts), with the same rules, and nothing else is guessed:
// - an app action whose answer carried the app's own `undo` (CONTRACT "Undo from the bar"), one of the same app's own actions that
//   passes the same refusal rule as every step Tab runs (`refusal`): an undo that sends, deletes, posts, pays or approves is never
//   run from here. `reverseOfAction` decides it, and it is checked again against the catalog just before it runs.
// - what Say it opened that was not there before: Tab closes a page it opened in a tab of its own; Say it opens panes, so it closes
//   a pane it opened, only when that pane is new and opening it took no other pane's place (closing it would not bring that one
//   back). A pane that was already on the desk, or one the person has since made private, is left as it is.
// A step with no such reverse (one of Mini's own commands, which keep their own undo; an action whose app gave none) is named as
// one that can't be undone. Reverses run last step first, through the host's ordinary action path, so its rules and approvals
// apply. Nothing is kept beyond this window's memory, and the record is gone once it ran or ten minutes passed.
import type { ActionDef } from "@mini/types";
import { refusal, type DeskStep } from "./deskTab";
import { reverseOfAction, type Reverse } from "./deskTabUndo";

/** How long what Say it did can be taken back: the design's ten minutes. */
export const SAYIT_UNDO_MS = 10 * 60_000;

type ActionStep = Extract<DeskStep, { kind: "action" }>;
type ActionReverse = Extract<Reverse, { kind: "action" }>;

/** One step's reverse: the app's own undo action, or closing the pane Say it opened. */
export type SayReverse = ActionReverse | { kind: "pane"; appId: string; appName: string; pane: string };

/** One step Say it ran: what it was called, and its reverse or why it has none. */
export interface SayRan { title: string; reverse: SayReverse | string }

/** What the last spoken plan did, kept for SAYIT_UNDO_MS. */
export interface SayDone { at: number; said: string; ran: readonly SayRan[] }

/**
 * What Undo offers now: the reverses that can run (last step first) and the steps that can't be undone, each with why; or why
 * nothing can be undone.
 */
export type SayUndoOffer = { ok: true; reverses: SayReverse[]; cant: string[] } | { ok: false; why: string };

/** The reverse of a pane Say it opened, or why it has none. `before`/`after`: the desk's view ids around the open. */
export function reverseOfOpen(appName: string, appId: string, opened: string | null, before: readonly string[], after: readonly string[]): SayReverse | string {
  if (!opened || !after.includes(opened)) return `Mini cannot tell which pane opening ${appName} used`;
  if (before.includes(opened)) return `${appName} was already on the desk, so there is nothing to close`;
  if (before.some((id) => !after.includes(id))) return `opening ${appName} took another pane's place, and closing it would not bring that one back`;
  return { kind: "pane", appId, appName, pane: opened };
}

type ActionLook = Pick<ActionDef, "id" | "title" | "sideEffect"> & { appId?: string; appName?: string };

/** The step Tab's rules judge for an action Say it ran: its app, its id, its title and its side effect, with what it was given. */
export function actionStepOf(info: ActionLook & { appId: string; appName: string }, input: Record<string, unknown>): ActionStep {
  return { kind: "action", at: 0, appId: info.appId, appName: info.appName, action: info.id, title: info.title, sideEffect: info.sideEffect, input };
}

/**
 * The reverse of an action Say it ran, from its answer, or why it has none: Tab's `reverseOfAction`, against the actions the same
 * app lists. `info`: the action as the catalog lists it, or undefined when Mini could not look it up.
 */
export function reverseOfInvoke(title: string, info: (ActionLook & { appId: string; appName: string }) | undefined, input: Record<string, unknown>, output: unknown, catalog: readonly ActionLook[]): SayReverse | string {
  if (!info) return `Mini could not look up “${title}”, so it can't tell how to take it back`;
  const own = catalog.filter((a) => a.appId === undefined || a.appId === info.appId);
  const r = reverseOfAction(actionStepOf(info, input), output, own);
  if (typeof r === "string") return r.replace("a step Tab never runs", "a step Mini never runs by itself");
  return typeof r === "string" || r.kind === "action" ? r : `Mini can't tell how to take back “${title}”`;
}

/** Why one of Mini's own commands has no reverse here. */
export const commandWhy = "it is one of Mini's own commands, which keep their own undo (such as Undo layout change)";

/** What Undo offers for `done` at `now`: null when there is nothing (no record, or its ten minutes are over). */
export function sayUndoOffer(done: SayDone | null, now: number): SayUndoOffer | null {
  if (!done || now < done.at || now - done.at >= SAYIT_UNDO_MS || !done.ran.length) return null;
  const reverses: SayReverse[] = [];
  const cant: string[] = [];
  for (const r of done.ran) {
    if (typeof r.reverse === "string") cant.push(`“${r.title}” can't be undone: ${r.reverse}`);
    else reverses.push(r.reverse);
  }
  if (!reverses.length) return { ok: false, why: cant.join(". ") };
  return { ok: true, reverses: reverses.reverse(), cant };
}

/** One reverse in words, as the Done line and the command bar say it. */
export function sayReverseWords(r: SayReverse): string {
  return r.kind === "pane" ? `Close ${r.appName}` : (r.line ?? r.step.title);
}

/** The whole Undo in one sentence. */
export function sayUndoWords(o: Extract<SayUndoOffer, { ok: true }>): string {
  return o.reverses.map(sayReverseWords).join(", then ");
}

/** Whole minutes left of the ten, rounded up (at least 1 while any is left). */
export function minutesLeft(done: SayDone, now: number): number {
  return Math.max(1, Math.ceil((SAYIT_UNDO_MS - (now - done.at)) / 60_000));
}

/**
 * An action reverse as it may run now, against the catalog as it is now: the app must still list that action, and with its
 * side effect today it must still pass Tab's refusal rule, so an undo that came to delete, send or approve is refused. The step
 * to run, or why not.
 */
export function reverseNow(r: ActionReverse, catalog: readonly ActionLook[]): ActionStep | string {
  const def = catalog.find((a) => a.id === r.step.action && (a.appId === undefined || a.appId === r.step.appId));
  if (!def) return `${r.step.appName} no longer lists the action that takes it back, so Undo stopped there.`;
  const step: ActionStep = { ...r.step, title: def.title, sideEffect: def.sideEffect };
  const no = refusal(step);
  return no ? `Mini does not run that undo: ${no}.` : step;
}

const UNDO_WORDS = new Set([
  "undo", "undo that", "undo it", "undo this", "undo what i said", "undo the last one", "undo last", "undo the last command",
  "take that back", "take it back", "undo please", "please undo that",
]);
/** A whole utterance that asks to take back what Say it just did ("undo that"). Already normalised words (sayIt.ts `normalize`). */
export function isUndoWords(normalised: string): boolean {
  return UNDO_WORDS.has(normalised.replace(/\b(mini|thanks|thank you)\b/g, " ").replace(/\s+/g, " ").trim());
}
/** Live words that may still turn into "undo that" or "take that back". */
export function mayBeUndo(normalised: string): boolean {
  const t = normalised.replace(/\s+/g, " ").trim();
  if (!t) return false;
  for (const w of UNDO_WORDS) if (w.startsWith(t)) return true;
  return false;
}
