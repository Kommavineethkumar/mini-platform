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
// Round forty-three, what the Agent carried between two panes: the hub's demo has the Agent copy three prices from the
// Browser into a Notes table, and the ledger on the line between those two panes says so, wherever the Agent itself sits
// (most often the sidebar, with no pane of its own, where the crossings above are not drawn). When one run read from the app
// of one pane (an action that only reads) and, within AGENT_CARRY_MS, changed the app of another pane on this device, that
// is a `carry` from the first pane to the second. Both panes must be the only pane of their app in this window, and the
// pane read from must still be the one that showed that app when the read happened. What is kept: the two action ids and
// how the person let the change run. Not what was read or written, and not a claim that the one went into the other: the
// row says "The Agent read from Browser, then changed Notes". Bursts fold as above, by run and the two apps.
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

/** How long after a read in one app a change in another, in the same run, still counts as carried from it. */
export const AGENT_CARRY_MS = 120_000;
/** The most runs, and reads per run, remembered for pairing (the oldest go first). */
const CARRY_RUNS = 16, CARRY_READS = 8;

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

/** A read the Agent made in an app with one pane here: which pane, which action, and when. Ids only. */
interface CarryRead { item: string; action?: string; at: number }

/**
 * The pairing of reads and changes within a run. `saw` takes every Agent crossing in order and returns the carries it makes
 * now: for a change, one per app read from in the same run within `carryMs` before it (the latest read of each app), whose
 * pane is still the only one of that app in `l`. Reads are remembered only for an app with exactly one pane at the time.
 */
export function createCarryMemo(carryMs = AGENT_CARRY_MS, foldMs = AGENT_FOLD_MS) {
  const runs = new Map<string, Map<string, CarryRead>>();
  const folds = createAgentFold(foldMs);
  return {
    saw(c: AgentCrossing, l: ShellLayout, at: number): { from: { app: string; item: string }; to: { app: string; item: string }; readAction?: string }[] {
      if (!c.run) return [];
      if (c.content === "read") {
        const item = onlyPaneOf(l, c.app);
        if (!item) return [];
        let reads = runs.get(c.run);
        if (reads) runs.delete(c.run); // keep the latest run last
        else reads = new Map();
        runs.set(c.run, reads);
        reads.delete(c.app);
        reads.set(c.app, { item, ...(c.action ? { action: c.action } : {}), at });
        if (reads.size > CARRY_READS) { const first = reads.keys().next().value; if (first !== undefined) reads.delete(first); }
        if (runs.size > CARRY_RUNS) { const first = runs.keys().next().value; if (first !== undefined) runs.delete(first); }
        return [];
      }
      const reads = runs.get(c.run);
      const to = onlyPaneOf(l, c.app);
      if (!reads || !to) return [];
      const out: { from: { app: string; item: string }; to: { app: string; item: string }; readAction?: string }[] = [];
      for (const [app, r] of [...reads.entries()].reverse()) {
        if (app === c.app || at < r.at || at - r.at > carryMs) continue;
        // The pane read from must still be the one that showed that app then, and still its only pane.
        if (onlyPaneOf(l, app) !== r.item || r.item === to) continue;
        // Folded per run and pair of apps; a change the person said yes to is always its own (createAgentFold).
        if (!folds({ ...c, app: `${app}>${c.app}`, action: "" }, at)) continue;
        out.push({ from: { app, item: r.item }, to: { app: c.app, item: to }, ...(r.action ? { readAction: r.action } : {}) });
      }
      return out;
    },
  };
}

let carries = createCarryMemo();

/**
 * Record what the Agent carried between two app panes, by the activity row `ev` (a change after a read in the same run). The
 * number of carries recorded: 0 with the lab off, for a read (remembered for later) or when there is no pair here.
 */
export function recordAgentCarry(ev: MiniEvent, l: ShellLayout = layout.peek(), at: number = Date.now()): number {
  if (!labSeams.peek()) return 0;
  const c = agentCrossingOf(ev);
  if (!c) return 0;
  let n = 0;
  for (const k of carries.saw(c, l, at)) {
    const ok = recordSeam({ ...k, kind: "agent", content: "carry", ...(c.action ? { action: c.action } : {}), ...(c.approval ? { approval: c.approval } : {}) }, at);
    if (ok) n++;
  }
  return n;
}

const tap = (ev: MiniEvent) => { if (ev.type === "activity.appended") { recordAgentActivity(ev); recordAgentCarry(ev); } };

// Listen only while the lab is on; off forgets the folds and the reads (the log forgets itself, seamsSession.ts).
labSeams.subscribe((on) => {
  if (on) eventTaps.add(tap);
  else { eventTaps.delete(tap); fold = createAgentFold(); carries = createCarryMemo(); }
});
