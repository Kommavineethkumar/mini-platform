// Ask from where it asked (Labs, browse.html#ask-where): a page's permission request is answered under the address it came from
// with Allow once, Allow for this task or Don't allow. The rules are in core/prompts.ts; the card is ui/Prompts.tsx (PermissionBar).
// "For this task" is kept here, in this view's memory only (never stored, private tabs included): engines have no tab- or
// time-scoped grant and no revoke op, so each later request inside the task is allowed once by the Browser, and the task's answers
// are forgotten when it ends (tab closed, tab moved to another site, or the agent run that drove the tab let go of it).
// With the Labs switch (`labsAskWhere`) off nothing here is recorded or applied.
import { computed, signal } from "@preact/signals";
import { answerForTask, dropTaskAnswer, endTasks, taskAllows, type TaskAnswers, type TaskDecision, type TaskTab } from "./core/prompts";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsAskWhere`, off by default). */
export const askWhereOn = computed(() => settings.value.labsAskWhere === true);

/** Answers given "for this task" (and "Don't allow" this time, kept only so site information can offer a lasting block). */
export const taskAnswers = signal<TaskAnswers>([]);

/** The person answered a permission on this tab. Only with the switch on. */
export function noteTaskAnswer(tab: TaskTab, origin: string, permission: string, decision: TaskDecision, now = Date.now()): void {
  if (!askWhereOn.value) return;
  const next = answerForTask(taskAnswers.value, tab, origin, permission, decision, now);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}

/** True when the person allowed this for the task that is still going on this tab (pages.ts answers the page without asking). */
export const allowedForTask = (tab: TaskTab, origin: string, permission: string): boolean =>
  askWhereOn.value && taskAllows(taskAnswers.value, tab, origin, permission);

/** Forget the answers whose task ended. pages.ts calls it whenever the tabs change (a close, a new address, a run letting go). */
export function endFinishedTasks(tabs: readonly TaskTab[]): void {
  if (taskAnswers.value.length === 0) return;
  const next = endTasks(taskAnswers.value, tabs);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}

/** The answers still going on this tab, for site information. */
export const taskAnswersOf = (tabId: string) => taskAnswers.value.filter((x) => x.tabId === tabId);

/** Take one back (site information's "Stop allowing" or, after a lasting block is set, its "Don't allow" this time). */
export function forgetTaskAnswer(tabId: string, origin: string, permission: string): void {
  const next = dropTaskAnswer(taskAnswers.value, tabId, origin, permission);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}
