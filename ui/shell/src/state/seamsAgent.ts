// Living seams, what the Agent moved (round thirty-one; docs/design/mini-vision/shell.html#living-seams: "tells you exactly
// what the agent copied", for "anyone who wants to audit what the agent took"). The Agent does not paste or drag: it calls
// the actions of other apps through the host. Every such call is written to the activity log, and the host sends the shell
// each row (`activity.appended`, CONTRACT § 7). When a call by the Agent ran in an app that a pane in this window shows, and
// the Agent itself has a pane here, that is traffic across the line between the two panes, and the seam records it:
//
//   - an action that writes on this device (`sideEffect: "local"`) is a `change`, from the Agent's pane into the other one;
//   - an action that only reads (`sideEffect: "none"`) is a `read`, from the other pane into the Agent's.
//
// What is kept is the action's id (so the ledger can say it by the title the app's manifest gives it) and whether the
// person said yes to that one call or a rule of theirs allowed it. Never the call's input or output, its summary or the
// task. A call that sends something off the device or deletes (`external`, `destructive`) went past the pane, not into it,
// and is not a crossing; nor is one that failed, was denied or still waits. Each end must be exactly one pane on screen in
// this window when the row arrives (the columns and the dock): with two panes of one app, or none, it is not recorded,
// because a seam on the wrong divider would say something that did not happen. Bursts are folded: one run calling the same
// action of the same app again within AGENT_FOLD_MS is the same crossing, unless the person said yes to that call.
//
// It only listens with the lab (`labs.seams`) on, and records into the same session log as every other crossing
// (seamsSession.ts), which forgets it all when the lab goes off. It never asks the Agent or any app for anything.
import type { MiniEvent } from "@mini/types";
import { labSeams } from "./labs";
import type { ShellLayout } from "./layout";
import type { SeamApproval, SeamContent } from "./seams";
import { recordSeam } from "./seamsSession";
import { eventTaps, layout } from "./store";

/** One run calling the same action of the same app again within this long is folded into the crossing already recorded. */
export const AGENT_FOLD_MS = 30_000;

/** An Agent crossing worked out from an activity row: which app, which way, which action, and how it was let run. */
export interface AgentCrossing {
  /** The Agent's app (the actor's), and the app whose action it called. */
  agentApp: string;
  app: string;
  /** The run that made the call (only to fold bursts; never kept on the log). */
  run: string;
  content: Extract<SeamContent, "change" | "read">;
  action?: string;
  approval?: SeamApproval;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** How the person let a call run, from the row's `approvedBy`: a rule of theirs, or a request they said yes to. */
export function approvalOf(approvedBy: unknown): SeamApproval | undefined {
  const a = str(approvedBy);
  if (!a || a === "allowance") return undefined;
  return a.startsWith("rule:") ? "rule" : "once";
}

/**
 * The Agent crossing an `activity.appended` event describes, or null: only an action call by the built-in agent (actor
 * kind `agent`) that ran (`ok`) in another app and wrote on this device or only read.
 */
export function agentCrossingOf(ev: MiniEvent): AgentCrossing | null {
  if (ev.type !== "activity.appended") return null;
  const a = obj(ev.activity);
  if (a?.kind !== "action.invoke" || a.result !== "ok") return null;
  const actor = obj(a.actor);
  if (actor?.kind !== "agent") return null;
  const agentApp = str(actor.appId), app = str(a.appId), run = str(actor.runId);
  if (!agentApp || !app || app === agentApp || app === "core") return null;
  const detail = obj(a.detail) ?? {};
  const side = detail.sideEffect;
  const content = side === "local" ? "change" : side === "none" ? "read" : null;
  if (!content) return null;
  const out: AgentCrossing = { agentApp, app, run, content };
  const action = str(a.action);
  if (action) out.action = action;
  const approval = approvalOf(detail.approvedBy);
  if (approval) out.approval = approval;
  return out;
}

/** The one pane in this window (a column or the dock) that shows `app`, or null with none or more than one. */
export function onlyPaneOf(l: ShellLayout, app: string): string | null {
  const same = l.items.filter((i) => (i.slot === "pane" || i.slot === "dock") && i.appId === app);
  const only = same[0];
  return same.length === 1 && only ? only.id : null;
}

/** Per run, app, action and way: whether a call at `now` is a new crossing (not folded into one AGENT_FOLD_MS before). */
export function createAgentFold(foldMs = AGENT_FOLD_MS) {
  const last = new Map<string, number>();
  return (c: AgentCrossing, now: number): boolean => {
    // A call the person said yes to is always its own crossing: it is what they will look for.
    if (c.approval === "once") return true;
    const key = `${c.run}|${c.app}|${c.action ?? ""}|${c.content}`;
    const was = last.get(key);
    last.set(key, now);
    if (last.size > 128) for (const k of [...last.keys()].slice(0, last.size - 128)) last.delete(k);
    return was === undefined || now < was || now - was >= foldMs;
  };
}

let fold = createAgentFold();

/** Record the crossing `ev` describes, against layout `l`. False (nothing kept) with the lab off or when it is no crossing here. */
export function recordAgentActivity(ev: MiniEvent, l: ShellLayout = layout.peek(), at: number = Date.now()): boolean {
  if (!labSeams.peek()) return false;
  const c = agentCrossingOf(ev);
  if (!c) return false;
  const agentPane = onlyPaneOf(l, c.agentApp), appPane = onlyPaneOf(l, c.app);
  if (!agentPane || !appPane) return false;
  if (!fold(c, at)) return false;
  const agent = { app: c.agentApp, item: agentPane }, other = { app: c.app, item: appPane };
  const [from, to] = c.content === "change" ? [agent, other] : [other, agent];
  return recordSeam({ from, to, kind: "agent", content: c.content, ...(c.action ? { action: c.action } : {}), ...(c.approval ? { approval: c.approval } : {}) }, at);
}

const tap = (ev: MiniEvent) => { if (ev.type === "activity.appended") recordAgentActivity(ev); };

// Listen only while the lab is on; off forgets the folds (the log forgets itself, seamsSession.ts).
labSeams.subscribe((on) => {
  if (on) eventTaps.add(tap);
  else { eventTaps.delete(tap); fold = createAgentFold(); }
});
