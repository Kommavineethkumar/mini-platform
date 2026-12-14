// Labs, Ask from where it asked, round seventy-two: the agent's last step on each tab, and where each page dialog on a tab the agent
// drives asked from (core/askDialog.ts has the rules and the words; ui/Prompts.tsx PageDialog shows the line).
//
// automation.ts tells this module when the agent starts and ends a step on a control (from its own snapshot, before acting), and
// when a dialog is queued on an agent's tab the line is worked out once and kept while the dialog waits. Only with the switch on;
// never for a private tab; in this view's memory only, never stored or sent. A dialog that leaves the queue takes its line, a tab
// that closes takes its step, and the switch going off forgets both. It decides and answers nothing.
//
// The same switch also covers a page that keeps raising dialogs (core/askDialog.ts DIALOG_LOOP_COUNT in DIALOG_LOOP_WINDOW_MS): on a
// web page of a tab the person drives, the third alert, confirm or prompt in the window is offered "Stop this page asking". Pressing
// it answers what waits as dismissed and dismisses later ones from the same site until the tab leaves that site or closes. Only times
// and sites are kept, in memory, never the page's words. It never applies to a leave-page question, an agent's tab or a private view.
import { effect, signal, untracked } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { PAGE_STOPPED_TOAST, countsForLoop, dialogBurst, dialogFromOf, stepKindOf, webOriginOf, type AgentStep, type DialogFrom } from "./core/askDialog";
import type { DialogPrompt, Prompt } from "./core/prompts";
import type { Tab } from "./core/types";
import { onPromptQueued, prompts, quietToast, settlePrompt } from "./live";
import { tabs } from "./state";
import { wv } from "./webview";

const steps = new Map<string, AgentStep>();
/** Where each waiting dialog on an agent's tab asked from, by request id. */
export const dialogFroms = signal<ReadonlyMap<string, DialogFrom>>(new Map());
/** When each tab's dialogs came, for the site they came from; a tab the person muted, with its site; the waiting dialogs that are a loop. */
const hits = new Map<string, { origin: string; times: number[] }>();
const muted = new Map<string, string>();
const dialogLoops = signal<ReadonlySet<string>>(new Set());

/** The agent is about to act on `node` on this tab (automation.ts `announce`). Only with the switch on; never on a private tab. */
export function noteAgentStepStart(tab: { id: string; private?: boolean }, verb: string, node: { name?: string; role?: string } | undefined, now = Date.now()): void {
  if (!askWhereOn.peek() || tab.private) { steps.delete(tab.id); return; }
  const { kind, key } = stepKindOf(verb);
  steps.set(tab.id, { tabId: tab.id, kind, name: node?.name ?? "", role: node?.role ?? "", ...(key ? { key } : {}), startedAt: now });
}

/** The agent's step on this tab is over (automation.ts `step`), done or failed. */
export function noteAgentStepEnd(tabId: string, now = Date.now()): void {
  const s = steps.get(tabId);
  if (s && s.endedAt === undefined) steps.set(tabId, { ...s, endedAt: now });
}

/** A tab closed: its step, its dialog count and its mute go. */
export const forgetAgentSteps = (tabId: string): void => { steps.delete(tabId); hits.delete(tabId); muted.delete(tabId); };

/** What a waiting dialog's line is, while the switch is on. */
export function dialogFromFor(requestId: string): DialogFrom | undefined {
  if (!askWhereOn.value) return undefined;
  return dialogFroms.value.get(requestId);
}

/** Whether a waiting dialog is the page's third inside the window, while the switch is on. */
export const dialogLoopFor = (requestId: string): boolean => askWhereOn.value && dialogLoops.value.has(requestId);

const originOfTab = (tabId: string): string => webOriginOf(tabs.peek().tabs.find((t) => t.id === tabId)?.url);

/** Answer a page dialog as dismissed. A reply the page never gets ends by the engine's own wait running out. */
function dismiss(p: DialogPrompt, onFail: (e: unknown) => void = () => {}): void {
  settlePrompt(p.requestId, "dismissed");
  void wv.answerDialog(p.wvId, p.requestId, false).catch(onFail);
}

/** A dialog on a tab the person drives: dismissed when its site is muted, else counted, and marked when it makes a loop. */
function noteOwnDialog(p: DialogPrompt): void {
  const origin = originOfTab(p.tabId);
  if (!origin) return;
  if (muted.get(p.tabId) === origin) { dismiss(p); return; }
  muted.delete(p.tabId);
  const kept = hits.get(p.tabId);
  const { times, looping } = dialogBurst(kept?.origin === origin ? kept.times : [], p.at);
  hits.set(p.tabId, { origin, times });
  watchTabs();
  if (looping) dialogLoops.value = new Set(dialogLoops.peek()).add(p.requestId);
}

/** "Stop this page asking": what waits on the tab is dismissed, and so is what the same site asks next, until the tab leaves it. */
export function stopPageAsking(tabId: string, onFail: (e: unknown) => void): void {
  const origin = originOfTab(tabId);
  if (origin) { muted.set(tabId, origin); watchTabs(); }
  hits.delete(tabId);
  let told = false;
  const fail = (e: unknown) => { if (!told) { told = true; onFail(e); } };
  for (const p of prompts.peek()) if (p.kind === "dialog" && !p.agent && p.tabId === tabId && countsForLoop(p.dialog)) dismiss(p, fail);
  quietToast(PAGE_STOPPED_TOAST);
}

/** A prompt was queued: a dialog on a tab the agent drives gets its line, one on the person's own tab is counted. Exported for tests; startAskDialog wires it. */
export function noteDialogQueued(p: Prompt, isPrivate: (tabId: string) => boolean): void {
  if (p.kind !== "dialog" || !askWhereOn.peek() || isPrivate(p.tabId)) return;
  if (!p.agent) { if (countsForLoop(p.dialog)) noteOwnDialog(p); return; }
  const from = dialogFromOf(steps.get(p.tabId), p.dialog, p.at);
  if (!from) return;
  const next = new Map(dialogFroms.peek());
  next.set(p.requestId, from);
  dialogFroms.value = next;
}

function sweep(): void {
  if (!askWhereOn.peek()) {
    steps.clear(); hits.clear(); muted.clear(); unwatchTabs();
    if (dialogFroms.peek().size) dialogFroms.value = new Map();
    if (dialogLoops.peek().size) dialogLoops.value = new Set();
    return;
  }
  const waiting = new Set(prompts.peek().map((p) => p.requestId));
  const cur = dialogFroms.peek();
  if (![...cur.keys()].every((id) => waiting.has(id))) dialogFroms.value = new Map([...cur].filter(([id]) => waiting.has(id)));
  const loops = dialogLoops.peek();
  if (![...loops].every((id) => waiting.has(id))) dialogLoops.value = new Set([...loops].filter((id) => waiting.has(id)));
}

/** A tab that closed, or went to another site, takes its dialog count and its mute. */
function forgetMovedTabs(list: readonly Tab[]): void {
  const stays = (id: string, origin: string) => webOriginOf(list.find((t) => t.id === id)?.url) === origin;
  for (const [id, origin] of muted) if (!stays(id, origin)) muted.delete(id);
  for (const [id, h] of hits) if (!stays(id, h.origin)) hits.delete(id);
}

let offTabs: (() => void) | null = null;

/** Only once a tab has a count or a mute to forget does anything watch the tabs; with none, the tab list is never read. */
function watchTabs(): void {
  if (offTabs) return;
  offTabs = effect(() => { const list = tabs.value.tabs; untracked(() => forgetMovedTabs(list)); });
}

function unwatchTabs(): void { offTabs?.(); offTabs = null; }

let stop: (() => void) | null = null;

/** Watch for dialogs, and forget lines and counts as dialogs leave the queue, tabs move on or close, or the switch goes off. */
export function startAskDialog(isPrivate: (tabId: string) => boolean): void {
  if (stop) return;
  const offQueued = onPromptQueued((p) => noteDialogQueued(p, isPrivate));
  const offSweep = effect(() => { void askWhereOn.value; void prompts.value; untracked(sweep); });
  stop = () => { offQueued(); offSweep(); unwatchTabs(); };
}

/** Tests: start over. */
export function resetAskDialogForTests(): void { stop?.(); stop = null; unwatchTabs(); steps.clear(); hits.clear(); muted.clear(); dialogFroms.value = new Map(); dialogLoops.value = new Set(); }
/** Tests: the step kept for a tab. */
export const agentStepOf = (tabId: string): AgentStep | undefined => steps.get(tabId);
