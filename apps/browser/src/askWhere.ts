// Ask from where it asked (Labs, browse.html#ask-where): a page's permission request is answered under the address it came from
// with Allow once, Allow for this task or Don't allow. The rules are in core/prompts.ts; the card is ui/Prompts.tsx (PermissionBar).
// "For this task" is kept here, in this view's memory only (never stored, private tabs included): engines have no tab- or
// time-scoped grant and no revoke op, so each later request inside the task is allowed once by the Browser, and the task's answers
// are forgotten when it ends (tab closed, tab moved to another site, or the agent run that drove the tab let go of it).
// With the Labs switch (`labsAskWhere`) off nothing here is recorded or applied.
import { computed, effect, signal } from "@preact/signals";
import { answerForTask, answerOnce, dropTaskAnswer, endOnce, endTasks, taskAllows, type OnceAnswers, type TaskAnswers, type TaskDecision, type TaskTab } from "./core/prompts";
import type { AskFrom } from "./core/askAnchor";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsAskWhere`, off by default). */
export const askWhereOn = computed(() => settings.value.labsAskWhere === true);

/** Answers given "for this task" (and "Don't allow" this time, kept only so site information can offer a lasting block). */
export const taskAnswers = signal<TaskAnswers>([]);

/** The person answered a permission on this tab. Only with the switch on. `from` is where on the page it asked from, if known. */
export function noteTaskAnswer(tab: TaskTab, origin: string, permission: string, decision: TaskDecision, now = Date.now(), from?: AskFrom): void {
  if (!askWhereOn.value) return;
  const next = answerForTask(taskAnswers.value, tab, origin, permission, decision, now, from);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}

/**
 * Round eighteen: the Allow once answers given on each tab, so site information can list them with where they asked from. Shown
 * only: nothing here answers a request (the engine already answered that one, and the next one asks again). In this view's memory
 * only, and gone when the tab navigates or closes.
 */
export const onceAnswers = signal<OnceAnswers>([]);

/** The person pressed Allow once on this tab. Only with the switch on. */
export function noteOnceAnswer(tab: TaskTab, origin: string, permission: string, now = Date.now(), from?: AskFrom): void {
  if (!askWhereOn.value) return;
  const next = answerOnce(onceAnswers.value, tab, origin, permission, now, from);
  if (next !== onceAnswers.value) onceAnswers.value = next;
}

/** The Allow once answers still shown for this tab, for site information. */
export const onceAnswersOf = (tabId: string) => onceAnswers.value.filter((x) => x.tabId === tabId);

/** Take one off the list (site information, once it was made lasting). */
export function dropOnceAnswer(tabId: string, origin: string, permission: string): void {
  const next = onceAnswers.value.filter((x) => !(x.tabId === tabId && x.origin === origin && x.permission === permission));
  if (next.length !== onceAnswers.value.length) onceAnswers.value = next;
}

/** True when the person allowed this for the task that is still going on this tab (pages.ts answers the page without asking). */
export const allowedForTask = (tab: TaskTab, origin: string, permission: string): boolean =>
  askWhereOn.value && taskAllows(taskAnswers.value, tab, origin, permission);

/** Forget the answers whose task ended. pages.ts calls it whenever the tabs change (a close, a new address, a run letting go). */
export function endFinishedTasks(tabs: readonly TaskTab[]): void {
  const once = endOnce(onceAnswers.value, tabs);
  if (once !== onceAnswers.value) onceAnswers.value = once;
  if (taskAnswers.value.length === 0) return;
  const next = endTasks(taskAnswers.value, tabs);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}

/** The answers still going on this tab, for site information. */
export const taskAnswersOf = (tabId: string) => taskAnswers.value.filter((x) => x.tabId === tabId);

// The switch going off while the Browser is open: what was remembered stops applying, and does not come back if it is turned on again.
let wasOn = askWhereOn.peek();
effect(() => {
  const on = askWhereOn.value;
  if (wasOn && !on) {
    if (taskAnswers.peek().length) taskAnswers.value = [];
    if (onceAnswers.peek().length) onceAnswers.value = [];
  }
  wasOn = on;
});

/** Take one back (site information's "Stop allowing" or, after a lasting block is set, its "Don't allow" this time). */
export function forgetTaskAnswer(tabId: string, origin: string, permission: string): void {
  const next = dropTaskAnswer(taskAnswers.value, tabId, origin, permission);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}
