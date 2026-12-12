// Labs, Ask from where it asked, round seventy-two: the agent's last step on each tab, and where each page dialog on a tab the agent
// drives asked from (core/askDialog.ts has the rules and the words; ui/Prompts.tsx PageDialog shows the line).
//
// automation.ts tells this module when the agent starts and ends a step on a control (from its own snapshot, before acting), and
// when a dialog is queued on an agent's tab the line is worked out once and kept while the dialog waits. Only with the switch on;
// never for a private tab; in this view's memory only, never stored or sent. A dialog that leaves the queue takes its line, a tab
// that closes takes its step, and the switch going off forgets both. It decides and answers nothing.
import { effect, signal, untracked } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { dialogFromOf, stepKindOf, type AgentStep, type DialogFrom } from "./core/askDialog";
import type { Prompt } from "./core/prompts";
import { onPromptQueued, prompts } from "./live";

const steps = new Map<string, AgentStep>();
/** Where each waiting dialog on an agent's tab asked from, by request id. */
export const dialogFroms = signal<ReadonlyMap<string, DialogFrom>>(new Map());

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

/** A tab closed: its step goes. */
export const forgetAgentSteps = (tabId: string): void => { steps.delete(tabId); };

/** What a waiting dialog's line is, while the switch is on. */
export function dialogFromFor(requestId: string): DialogFrom | undefined {
  if (!askWhereOn.value) return undefined;
  return dialogFroms.value.get(requestId);
}

/** A prompt was queued: a dialog on a tab the agent drives gets its line. Exported for tests; startAskDialog wires it. */
export function noteDialogQueued(p: Prompt, isPrivate: (tabId: string) => boolean): void {
  if (p.kind !== "dialog" || !p.agent || !askWhereOn.peek() || isPrivate(p.tabId)) return;
  const from = dialogFromOf(steps.get(p.tabId), p.dialog, p.at);
  if (!from) return;
  const next = new Map(dialogFroms.peek());
  next.set(p.requestId, from);
  dialogFroms.value = next;
}

function sweep(): void {
  if (!askWhereOn.peek()) {
    steps.clear();
    if (dialogFroms.peek().size) dialogFroms.value = new Map();
    return;
  }
  const waiting = new Set(prompts.peek().map((p) => p.requestId));
  const cur = dialogFroms.peek();
  if ([...cur.keys()].every((id) => waiting.has(id))) return;
  dialogFroms.value = new Map([...cur].filter(([id]) => waiting.has(id)));
}

let stop: (() => void) | null = null;

/** Watch for dialogs on agent tabs, and forget lines as dialogs leave the queue or the switch goes off. */
export function startAskDialog(isPrivate: (tabId: string) => boolean): void {
  if (stop) return;
  const offQueued = onPromptQueued((p) => noteDialogQueued(p, isPrivate));
  const offSweep = effect(() => { void askWhereOn.value; void prompts.value; untracked(sweep); });
  stop = () => { offQueued(); offSweep(); };
}

/** Tests: start over. */
export function resetAskDialogForTests(): void { stop?.(); stop = null; steps.clear(); dialogFroms.value = new Map(); }
/** Tests: the step kept for a tab. */
export const agentStepOf = (tabId: string): AgentStep | undefined => steps.get(tabId);
