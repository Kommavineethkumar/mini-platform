// Tab for the desk, Undo of a finished move (labs.desktab; the move itself is state/deskTab.ts, the press state/deskTabStore.ts).
// Right after Tab finishes a move the Done line offers Undo, but only when every step of that move has a reverse the shell knows
// for certain; otherwise it says the move can't be undone and offers nothing. This is the pure part: what each step's reverse
// is, and whether the move as a whole has one.
//
// The reverses the shell knows:
// - a page Tab opened in a Browser pane, in a tab of its own that was not there before: close that tab (the Browser's own Close
//   tab, `sidebar.close`). A page that went to a tab already open, or that Mini cannot tell apart, has no reverse.
// - an app action whose answer carried the app's own `undo` (CONTRACT "Undo from the bar": one of the same app's own actions with
//   its input, checked by the bar's `undoOf`): run that action. Only when the app lists it, and only when it passes the same rule
//   as every step Tab runs (`refusal`): an undo that sends, deletes, posts, pays or approves is not run by Tab, so that move
//   can't be undone here (the bar or the app itself may still take it back).
// Nothing is guessed, nothing is kept beyond the Done line, and the reverse runs only on the person's press.
import type { ActionDef } from "@mini/types";
import { undoOf } from "../frame/palette/barUndo";
import { pageWords, refusal, type DeskStep } from "./deskTab";

type ActionStep = Extract<DeskStep, { kind: "action" }>;
type PageStep = Extract<DeskStep, { kind: "navigate" }>;

/** One step's reverse. */
export type Reverse =
  /** Close the tab Tab opened: in `appId`'s pane `pane`, at `url`, one that was not among `before` (the app's rows just before). */
  | { kind: "close"; appId: string; appName: string; pane: string; url: string; before: readonly string[] }
  /** Run the app's own undo action. `line`: what it does, in the app's words. */
  | { kind: "action"; step: ActionStep; line: string | null };

/** What the Done line offers: Undo with the reverses in the order they run (last step first), or why there is none. */
export type UndoOffer = { ok: true; reverses: Reverse[] } | { ok: false; why: string };

/**
 * The reverse of a page Tab opened, or why it has none. `before`: the ids of the app's sidebar rows just before it opened, or
 * null when one of them already showed that page (the Browser then shows that tab rather than opening one, and closing it would
 * take away a tab the person had).
 */
export function reverseOfPage(s: PageStep, before: readonly string[] | null): Reverse | string {
  if (!s.pane) return "Mini cannot tell which pane the page opened in";
  if (before === null) return `${pageWords(s.url)} was already open in a tab, so there is nothing of Tab's to close`;
  return { kind: "close", appId: s.appId, appName: s.appName, pane: s.pane, url: s.url, before };
}

/**
 * The reverse of an action Tab ran, from its answer, or why it has none: the answer gave no undo, the undo is not one of the
 * app's own actions, or it is a step Tab never runs.
 */
export function reverseOfAction(s: ActionStep, output: unknown, actions: readonly Pick<ActionDef, "id" | "title" | "sideEffect">[] | undefined): Reverse | string {
  const u = undoOf(output);
  if (!u) return `${s.appName} gave no way to take back “${s.title}”`;
  const def = actions?.find((d) => d.id === u.action);
  if (!def) return `${s.appName} no longer lists the action that takes back “${s.title}”`;
  const step: ActionStep = { kind: "action", at: 0, appId: s.appId, appName: s.appName, action: def.id, title: def.title, sideEffect: def.sideEffect, input: u.input };
  const no = refusal(step);
  if (no) return `taking back “${s.title}” would mean a step Tab never runs (${no})`;
  return { kind: "action", step, line: u.line };
}

/** The whole move's Undo: every step must have a reverse; they run last step first. */
export function undoOffer(perStep: readonly (Reverse | string)[]): UndoOffer {
  if (!perStep.length) return { ok: false, why: "nothing was done" };
  const why = perStep.find((r): r is string => typeof r === "string");
  if (why !== undefined) return { ok: false, why };
  return { ok: true, reverses: [...(perStep as Reverse[])].reverse() };
}

/** One reverse in words, as the Done line's Undo and the command bar say it. */
export function reverseWords(r: Reverse): string {
  if (r.kind === "close") return `Close ${pageWords(r.url)} in ${r.appName}`;
  return r.line ?? r.step.title;
}

/** The whole Undo in one sentence. */
export function undoWords(o: Extract<UndoOffer, { ok: true }>): string {
  return o.reverses.map(reverseWords).join(", then ");
}

/** The tab a close reverse closes, among the app's rows now: the one new row showing that page, else the one new row of that pane. */
export function tabToClose<T extends { id: string; appId: string; url?: string; ownerInstance?: string; private?: boolean; pinned?: boolean; state?: { agent?: boolean } }>(
  r: Extract<Reverse, { kind: "close" }>, rows: readonly T[],
): T | null {
  const before = new Set(r.before);
  const fresh = rows.filter((e) => e.appId === r.appId && !before.has(e.id));
  const byUrl = fresh.filter((e) => e.url === r.url);
  const pick = byUrl.length === 1 ? byUrl[0] : byUrl.length ? undefined : (() => { const own = fresh.filter((e) => e.ownerInstance === r.pane); return own.length === 1 ? own[0] : undefined; })();
  // A tab the person has since made private, pinned, or handed to an agent is no longer just the page Tab opened.
  if (!pick || pick.private || pick.pinned || pick.state?.agent) return null;
  return pick;
}
