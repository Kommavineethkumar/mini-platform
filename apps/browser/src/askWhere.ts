// Ask from where it asked (Labs, browse.html#ask-where): a page's permission request is answered under the address it came from
// with Allow once, Allow for this task or Don't allow. The rules are in core/prompts.ts; the card is ui/Prompts.tsx (PermissionBar).
// "For this task" is kept here, in this view's memory only (never stored, private tabs included): engines have no tab- or
// time-scoped grant and no revoke op, so each later request inside the task is allowed once by the Browser, and the task's answers
// are forgotten when it ends (tab closed, tab moved to another site, or the agent run that drove the tab let go of it).
// With the Labs switch (`labsAskWhere`) off nothing here is recorded or applied.
import { computed, effect, signal } from "@preact/signals";
import { answerForTask, answerOnce, dropTaskAnswer, endOnce, endTasks, taskAllows, type OnceAnswers, type TaskAnswers, type TaskDecision, type TaskTab } from "./core/prompts";
import type { AskFrom } from "./core/askAnchor";
import type { AnsweredAsBefore, Decision } from "./core/askBefore";
import { dropAgentNoesFor, endAgentNoes, noteAgentNoIn, type AgentNoes } from "./core/agentNo";
import { endPopupFroms, followPopupIn, notePopupIn, type PopupFrom, type PopupFroms, type PopupStep } from "./core/askPopup";
import { endDownloadFroms, endDownloadOrigins, noteDownloadIn, noteDownloadOriginIn, type DownloadFroms, type DownloadOrigin, type DownloadOrigins } from "./core/askDownload";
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
  const noes = endAgentNoes(agentNoes.value, tabs);
  if (noes !== agentNoes.value) agentNoes.value = noes;
  const pops = endPopupFroms(popupFroms.peek(), tabs);
  if (pops !== popupFroms.peek()) popupFroms.value = pops;
  const downs = endDownloadFroms(downloadFroms.peek(), tabs);
  if (downs !== downloadFroms.peek()) downloadFroms.value = downs;
  if (taskAnswers.value.length === 0) return;
  const next = endTasks(taskAnswers.value, tabs);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}

/** The answers still going on this tab, for site information. */
export const taskAnswersOf = (tabId: string) => taskAnswers.value.filter((x) => x.tabId === tabId);

/**
 * Round twenty-three: the latest request on each tab that a lasting answer settled without asking (pages.ts `autoAnswer`), so the
 * mark in the address can say "Allowed as before" for a moment. Shown only: it is noted after the answer went, never consulted
 * for one. In this view's memory only; the page's own origin only, the one site information lists; never a private or agent tab.
 */
export const answeredAsBefore = signal<Record<string, AnsweredAsBefore>>({});

/** A lasting answer just settled a request on this tab. Only with the switch on. */
export function noteAnsweredAsBefore(tab: { id: string; url: string; private?: boolean; agent?: boolean }, origin: string, permissions: readonly string[], decision: Decision, now = Date.now()): void {
  if (!askWhereOn.value || tab.private || tab.agent) return;
  let page = "";
  try { page = new URL(tab.url).origin; } catch { return; }
  if (page !== origin) return;
  answeredAsBefore.value = { ...answeredAsBefore.value, [tab.id]: { tabId: tab.id, origin, permissions: [...permissions], decision, at: now } };
}

/**
 * Round forty-one (core/agentNo.ts): the permissions the agent said no to on its own tab, so site information and the address can
 * show why a button did nothing. Shown only: never consulted for an answer. In this view's memory only, and gone when the tab's page
 * changes or the tab closes, or when the person answers the same request on that tab since.
 */
export const agentNoes = signal<AgentNoes>([]);

/** The agent said no to a permission on its own tab. Only with the switch on, never on a private tab. */
export function noteAgentNo(tab: { id: string; url: string; private?: boolean }, origin: string, permission: string, by: string, now = Date.now(), from?: AskFrom): void {
  if (!askWhereOn.peek() || tab.private) return;
  const next = noteAgentNoIn(agentNoes.peek(), tab, origin, permission, by, now, from);
  if (next !== agentNoes.peek()) agentNoes.value = next;
}

/** The agent's noes still shown for this tab. */
export const agentNoesOf = (tabId: string) => agentNoes.value.filter((x) => x.tabId === tabId);

/** The person answered this request on the tab since: the agent's no for it is no longer the reason, so it goes. */
export function dropAgentNoes(tabId: string, origin: string, permissions: readonly string[]): void {
  const next = dropAgentNoesFor(agentNoes.peek(), tabId, origin, permissions);
  if (next !== agentNoes.peek()) agentNoes.value = next;
}

/**
 * Round fifty-two (core/askPopup.ts): where each pop-up tab came from, so site information on it can say which site opened it and
 * from which control. Shown only. In this view's memory only, never for a private tab, and gone when the tab closes.
 */
export const popupFroms = signal<PopupFroms>([]);

/** A page opened this tab as a pop-up; `anchor` is what was found pressed as it arrived. Only with the switch on. */
export function notePopupFrom(e: Parameters<typeof notePopupIn>[1], now = Date.now()): void {
  if (!askWhereOn.peek()) return;
  const next = notePopupIn(popupFroms.peek(), e, now);
  if (next !== popupFroms.peek()) popupFroms.value = next;
}

/**
 * Round sixty-six: the pop-up tab moved or finished loading while it was still opening, so a redirect keeps its mark (core/askPopup.ts
 * `followPopupIn`). Only with the switch on; nothing for a tab that is no pop-up.
 */
export function followPopup(tabId: string, step: PopupStep, now = Date.now()): void {
  if (!askWhereOn.peek()) return;
  const list = popupFroms.peek();
  if (list.length === 0) return;
  const next = followPopupIn(list, tabId, step, now);
  if (next !== list) popupFroms.value = next;
}

/** Where this tab came from as a pop-up, with the switch on. */
export const popupFromOf = (tabId: string): PopupFrom | undefined =>
  askWhereOn.value ? popupFroms.value.find((x) => x.tabId === tabId) : undefined;

/**
 * Round fifty-eight (core/askDownload.ts): where each download started on a tab's page came from, so site information can list the
 * downloads started from that page and what was used. Shown only. In this view's memory only, never for a private tab, and gone
 * when the tab closes or leaves that page.
 */
export const downloadFroms = signal<DownloadFroms>([]);

/** A download started on this tab; `anchor` is what was found pressed as it arrived. Only with the switch on. */
export function noteDownloadFrom(e: Parameters<typeof noteDownloadIn>[1], now = Date.now()): void {
  if (!askWhereOn.peek()) return;
  const next = noteDownloadIn(downloadFroms.peek(), e, now);
  if (next !== downloadFroms.peek()) downloadFroms.value = next;
  // Round sixty: the same, kept by the Downloads list's row so the row can say it after the tab moves on.
  const origins = noteDownloadOriginIn(downloadOrigins.peek(), e, now);
  if (origins !== downloadOrigins.peek()) downloadOrigins.value = origins;
}

/**
 * Round sixty (core/askDownload.ts): where each row in the Downloads list came from, so the row can say it for as long as it is in
 * the list. Shown only. In this view's memory only, never for a private tab, and gone when the row leaves the list or the switch goes off.
 */
export const downloadOrigins = signal<DownloadOrigins>([]);

/** Where this Downloads list row came from, with the switch on. */
export const downloadOriginOf = (rowId: string): DownloadOrigin | undefined =>
  askWhereOn.value ? downloadOrigins.value.find((x) => x.rowId === rowId) : undefined;

/** The Downloads list changed (askDownload.ts watches it): forget the rows that left it. */
export function endDownloadRows(rowIds: readonly string[]): void {
  const next = endDownloadOrigins(downloadOrigins.peek(), rowIds);
  if (next !== downloadOrigins.peek()) downloadOrigins.value = next;
}

// The switch going off while the Browser is open: what was remembered stops applying, and does not come back if it is turned on again.
let wasOn = askWhereOn.peek();
effect(() => {
  const on = askWhereOn.value;
  if (wasOn && !on) {
    if (taskAnswers.peek().length) taskAnswers.value = [];
    if (onceAnswers.peek().length) onceAnswers.value = [];
    if (Object.keys(answeredAsBefore.peek()).length) answeredAsBefore.value = {};
    if (agentNoes.peek().length) agentNoes.value = [];
    if (popupFroms.peek().length) popupFroms.value = [];
    if (downloadFroms.peek().length) downloadFroms.value = [];
    if (downloadOrigins.peek().length) downloadOrigins.value = [];
  }
  wasOn = on;
});

/** Take one back (site information's "Stop allowing" or, after a lasting block is set, its "Don't allow" this time). */
export function forgetTaskAnswer(tabId: string, origin: string, permission: string): void {
  const next = dropTaskAnswer(taskAnswers.value, tabId, origin, permission);
  if (next !== taskAnswers.value) taskAnswers.value = next;
}
