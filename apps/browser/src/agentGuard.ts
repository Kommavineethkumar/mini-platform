// The rules every agent action starts with, before any page op is called: which tab, may the agent touch it, did the person
// take over or press Stop. Shared by the script-based actions (agent.ts) and the ref-based ones (automation.ts).
import { MiniApiError } from "@mini/sdk";
import { requirePersonalAccess } from "./access";
import { KV, type Tab } from "./core/types";
import { readStop, sparedByStop } from "./agentStop";
import { mini } from "./mini";
import { isBlocking } from "./core/prompts";
import { promptsOf } from "./live";
import { blockedTabs } from "./orgPolicy";
import { ensurePage, pages, takePage, waitLoaded } from "./pages";
import { dispatch, tabs } from "./state";

/** Tabs the agent opened itself: normal or private (a per-task Incognito tab is a private agent tab). */
export const agentTabs = () => tabs.value.tabs.filter((t) => t.agent);

export interface TabInput { tabId?: string; runId?: string }

/** The bookkeeping of one agent call (see agentPrompts.ts `withPrompts`): which tab it works on, and whether the caller has stopped waiting for it. */
export interface Call { tabId?: string; done: boolean }
export const CALL = Symbol("agent call");
export const callOf = (input: unknown): Call | undefined => (input as { [CALL]?: Call } | null | undefined)?.[CALL];
export const noteTab = (input: unknown, tabId: string) => { const c = callOf(input); if (c) c.tabId = tabId; };

/** A page dialog is open on this tab, so the page cannot do anything until it is answered. Turned into the `blocked_by_dialog` result. */
export class BlockedByDialog extends Error {
  constructor(readonly tabId: string) { super("A page dialog is open on this tab."); }
}
/** Refuse at once, before any op that would hang, when a dialog (alert, confirm, prompt, leave-page) is open on the tab. */
export function assertNotBlocked(t: Pick<Tab, "id">) {
  if (promptsOf(t.id).some(isBlocking)) throw new BlockedByDialog(t.id);
}

/** The tab a task works in: its latest one, or undefined when it has none open. */
export function tabOfRun(runId: unknown): Tab | undefined {
  // As a tab keeps it (agent.ts `runOf`).
  const id = typeof runId === "string" ? runId.trim().slice(0, 80) : "";
  return id ? agentTabs().filter((t) => t.run?.id === id).sort((a, b) => b.lastActive - a.lastActive)[0] : undefined;
}

/**
 * The tab an action works on. Without `tabId`: the task's own latest tab, else the agent's latest. With one: an agent tab, or a personal tab once the person
 * has said yes for this run (asked here, on first use). Private tabs of the person are never available.
 */
export async function pickTab(input: TabInput | undefined): Promise<Tab> {
  const tabId = input?.tabId;
  if (tabId) {
    const t = tabs.value.tabs.find((x) => x.id === tabId);
    if (!t) throw new MiniApiError("not_found", `There is no tab ${tabId}.`);
    if (t.agent) { noteTab(input, t.id); return t; }
    if (t.private) throw new MiniApiError("forbidden", "That is one of the person's private tabs. The agent can't use it. Open a page with browser.navigate.v1 instead.");
    await requirePersonalAccess(t, input?.runId);
    noteTab(input, t.id);
    return t;
  }
  const t = tabOfRun(input?.runId) ?? [...agentTabs()].sort((a, b) => b.lastActive - a.lastActive)[0];
  if (!t) throw new MiniApiError("not_found", "No agent tab is open yet. Call browser.navigate.v1 first.");
  noteTab(input, t.id);
  return t;
}

const STOP_WINDOW_MS = 60_000;
/** After the person presses Stop, the task they stopped is refused for a minute so it winds down (agentStop.ts says which that is). */
export async function assertNotStopped(input: TabInput | undefined) {
  const stop = readStop(await mini.kv.get<unknown>(KV.agentStop).catch(() => undefined));
  if (stop && Date.now() - stop.at < STOP_WINDOW_MS && !await sparedByStop(input?.runId, stop)) throw new MiniApiError("request_denied", "The person pressed Stop on the agent's tab. End the task now and tell them what you did so far.");
}

/** The person's own tabs have no "control"; an agent tab does, and the agent only acts while it holds it. */
export function mustBeDriving(t: Tab, opts: { navigating?: boolean } = {}) {
  // A link the agent followed (or a redirect) landed on a site the organization blocks: the page was closed, so say why instead of "no page".
  const b = blockedTabs.value[t.id];
  if (b && t.agent && !opts.navigating) throw new MiniApiError("denied_by_rule", `${b.title}. ${b.text} Go back to a page you may use with browser.navigate.v1, or tell the person the organisation's policy stopped it.`, 403, { host: b.host });
  if (!t.agent || t.control !== "person") return;
  if (t.paused) throw new MiniApiError("conflict", "The person paused the agent on this tab, so agent actions are paused here. Wait for them to resume it, or open a new agent tab with browser.navigate.v1 and newTab: true.");
  throw new MiniApiError("conflict", "The person took over this tab, so agent actions are paused here. Ask them to resume the agent, or open a new agent tab with browser.navigate.v1 and newTab: true.");
}

/** The check a long action repeats while it waits: Stop or a take-over ends the wait with the same sentence a new action would get. */
export async function assertStillAllowed(tabId: string, input: TabInput | undefined) {
  await assertNotStopped(input);
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) throw new MiniApiError("not_found", "The tab was closed.");
  mustBeDriving(t);
}

/** Make sure the tab has a live page (a hidden view starts with none), and wait for it to load. */
export async function ensureLive(t: Tab) {
  if (t.sleeping) await dispatch({ type: "wake", id: t.id });
  if (t.snoozedUntil) await dispatch({ type: "unsnooze", id: t.id, now: Date.now() });
  // Another Browser view holds this tab's page: the agent works in the view it was asked in, so bring the page here.
  if (pages.value[t.id]?.elsewhere) await takePage(t.id);
  // The person can close the tab at any of these waits.
  const here = (): Tab => {
    const now = tabs.value.tabs.find((x) => x.id === t.id);
    if (!now) throw new MiniApiError("not_found", "The tab was closed.");
    return now;
  };
  await ensurePage(here());
  await waitLoaded(t.id, 20000);
  here();
}
