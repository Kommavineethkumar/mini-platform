// AGT-08: where a run's steps reached, counted from what the run record already holds, and the receipt's
// Reversible / Not reversible verdict. Pure: no I/O, nothing re-run.
//
// A tool step is classed by the risk the gate recorded on it before it ran (`Step.risk`, core/gate.ts), or, for an older
// record without one, by the same pure classifier (`classifyActionRisk`) over its action, the catalog entry and its input.
//   read                              → a read (wherever it read)
//   write_local                       → a write in Mini
//   write_external, send_publish      → a write outside Mini (it reached past the device: a site, a mail, an MCP server)
//   destructive, credential           → in Mini or outside by the action's declared side effect (`external`, or a
//                                       `browser.` / `mcp.` action, is outside); with no side effect known: not classified
// The loop's own tools (`Step.virtual`: ask, delegate, plan, review, handoff, surface; its own list, plan and goal,
// `isUpkeepStep`) touch nothing themselves: "loop".
// A local agent's report (`kind: "agent"`) is work Mini did not run and cannot check: not classified.
// Only steps that finished `ok` and were really carried out count as reads or writes; a dry run's simulated write counts as
// simulated, a denied step as not allowed, a failed or stopped one as failed, and one still going as pending.
import { classifyActionRisk } from "../core/permissions";
import { isUpkeepStep } from "../core/virtual-names";
import type { ActionInfo, RiskClass, Run, Step } from "../core/types";

export type Reach = "read" | "mini" | "outside" | "loop" | "unclassified";

export interface ReachTally {
  /** Tool steps (the run's own count of steps), loop steps included. */
  steps: number;
  read: number;
  mini: number;
  outside: number;
  loop: number;
  /** Steps whose reach cannot be told from the record (see the header). */
  unclassified: number;
  /** Writes a dry run recorded instead of carrying out. */
  simulated: number;
  denied: number;
  failed: number;
  /** Of `failed`, those that were not reads: what they changed before failing is not known. */
  failedWrites: number;
  /** Of `failedWrites`, those that reached for outside Mini (or could not be classified). */
  failedOutside: number;
  pending: number;
  /** A write was started, but its outcome is not confirmed. */
  unconfirmed: number;
  /** Unconfirmed writes that could have reached outside Mini. */
  unconfirmedOutside: number;
}

type Info = Pick<ActionInfo, "id" | "sideEffect">;

const isOutsideAction = (action: string) => /^(mcp|browser)\./.test(action);

/** Where one step reached, by its recorded risk (or the classifier) and the action's declared side effect. */
export function stepReach(step: Pick<Step, "kind" | "action" | "risk" | "virtual" | "input"> & Partial<Pick<Step, "title" | "virtualKind">>, info?: Pick<ActionInfo, "sideEffect">): Reach {
  if (step.kind === "agent") return "unclassified";
  if (step.kind !== "tool") return "loop";
  if (step.virtual || isUpkeepStep(step)) return "loop";
  const action = step.action ?? "";
  if (!action) return "unclassified";
  const risk: RiskClass = step.risk ?? classifyActionRisk(action, info, step.input);
  switch (risk) {
    case "read": return "read";
    case "write_local": return "mini";
    case "write_external":
    case "send_publish": return "outside";
    default: {
      // destructive, credential: the side effect says where.
      if (info?.sideEffect === "external" || isOutsideAction(action)) return "outside";
      if (info?.sideEffect === "local" || info?.sideEffect === "destructive") return "mini";
      return "unclassified";
    }
  }
}

/** The run's steps, tallied by where they reached and how they ended. `actions` is the catalog the view already holds. */
export function runReach(steps: readonly Step[], actions: readonly Info[] = []): ReachTally {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const t: ReachTally = { steps: 0, read: 0, mini: 0, outside: 0, loop: 0, unclassified: 0, simulated: 0, denied: 0, failed: 0, failedWrites: 0, failedOutside: 0, pending: 0, unconfirmed: 0, unconfirmedOutside: 0 };
  for (const s of steps) {
    if (s.kind === "model") continue;
    if (s.kind === "tool") t.steps++;
    const reach = stepReach(s, s.action ? byId.get(s.action) : undefined);
    if (reach === "loop") { t.loop++; continue; }
    if (s.status === "denied") { t.denied++; continue; }
    if (s.status === "error" || s.status === "stopped") {
      t.failed++;
      if (reach !== "read") t.failedWrites++;
      if (reach === "outside" || reach === "unclassified") t.failedOutside++;
      continue;
    }
    if (s.status === "running" || s.status === "waiting") { t.pending++; continue; }
    if (s.unsettled && !s.simulated && reach !== "read") {
      t.unconfirmed++;
      if (reach !== "mini") t.unconfirmedOutside++;
      continue;
    }
    if (reach === "unclassified") { t.unclassified++; continue; }
    if (s.simulated && reach !== "read") { t.simulated++; continue; }
    t[reach]++;
  }
  return t;
}

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** The line under the big number: "3 reads · 1 write in Mini". Only the counts there are, so a run that read says just that. */
export function reachLine(t: ReachTally): string {
  const parts: string[] = [];
  if (t.read) parts.push(n(t.read, "read"));
  if (t.mini) parts.push(`${n(t.mini, "write")} in Mini`);
  if (t.outside) parts.push(`${t.outside} outside Mini`);
  if (t.simulated) parts.push(`${t.simulated} simulated`);
  if (t.denied) parts.push(`${t.denied} not allowed`);
  if (t.failed) parts.push(`${t.failed} failed`);
  if (t.unconfirmed) parts.push(`${t.unconfirmed} unconfirmed`);
  if (t.pending) parts.push(`${t.pending} going`);
  if (t.unclassified) parts.push(`${t.unclassified} not classified`);
  return parts.join(" · ");
}

/** What an action does, for the line under its name on the run page, in place of the contract's word for it. */
export function sideEffectWords(sideEffect: string): string {
  switch (sideEffect) {
    case "none": return "only reads";
    case "local": return "makes changes in Mini";
    case "external": return "acts outside Mini";
    case "destructive": return "can delete";
    default: return sideEffect;
  }
}

export type Reversibility = { label: "Reversible" | "Nothing to undo" | "Not reversible" | "Can't tell"; kind: "ok" | "warn" | "neutral"; why: string };

/**
 * Whether what the run did can be undone. Not reversible as soon as one write reached outside Mini (a sent mail stays
 * sent). Nothing to undo when it changed nothing. Reversible when it changed only things in Mini and kept a checkpoint of
 * what it replaced.
 * Otherwise (a step that could not be classified, a failure whose effect is unknown, in-Mini writes without a checkpoint,
 * or a run still going) it cannot tell.
 */
export function runReversibility(run: Pick<Run, "status" | "checkpointId" | "dryRun">, t: ReachTally): Reversibility {
  if (t.outside > 0) return { label: "Not reversible", kind: "warn", why: `${n(t.outside, "step")} reached outside Mini, which Mini cannot take back.` };
  if (run.status === "running" || run.status === "waiting" || t.pending > 0) return { label: "Can't tell", kind: "neutral", why: "The run is still going." };
  if (t.unconfirmed > 0) return { label: "Can't tell", kind: "neutral", why: `Whether ${n(t.unconfirmed, "write")} took effect was not confirmed.` };
  if (t.unclassified > 0) return { label: "Can't tell", kind: "neutral", why: `${n(t.unclassified, "step")} could not be classified from the record.` };
  if (t.failedOutside > 0) return { label: "Can't tell", kind: "neutral", why: `${n(t.failedOutside, "step")} that reached for outside Mini failed; whether it took effect is not known.` };
  if (t.failedWrites > 0 && !run.checkpointId) return { label: "Can't tell", kind: "neutral", why: `${n(t.failedWrites, "write")} failed part-way, and no checkpoint was kept to put things back.` };
  if (t.mini === 0 && t.failedWrites === 0) return { label: "Nothing to undo", kind: "neutral", why: run.dryRun || t.simulated ? "A dry run: nothing was changed." : "Nothing was changed." };
  if (!run.checkpointId) return { label: "Can't tell", kind: "neutral", why: "It changed things in Mini but kept no checkpoint." };
  return { label: "Reversible", kind: "ok", why: "Only things in Mini changed; the run's checkpoint keeps what they replaced." };
}

/** The receipt's short table: when, cost, what changed, what left Mini. */
export function receiptRows(o: { started: string; finished?: string; lastRecorded?: string; cost: string; tokens: string; t: ReachTally; checkpoint: boolean; grants: number }): [string, string][] {
  const { t } = o;
  const confirmedChanges = t.mini === 0
    ? t.simulated ? `Nothing (${n(t.simulated, "write")} simulated)` : "Nothing"
    : `${n(t.mini, "write")} in Mini${o.checkpoint ? " (undo from the checkpoint)" : ""}`;
  const unconfirmedMini = t.unconfirmed - t.unconfirmedOutside;
  const changed = unconfirmedMini ? (t.mini ? `${confirmedChanges} · ${unconfirmedMini} unconfirmed` : "Not confirmed") : confirmedChanges;
  // Failed/stopped and unsettled steps are counted separately; neither confirms an outside effect.
  const unconfirmedOutside = t.failedOutside + t.unconfirmedOutside;
  const outside = t.outside ? `${n(t.outside, "step")}${unconfirmedOutside ? ` · ${unconfirmedOutside} unconfirmed` : ""}`
    : unconfirmedOutside ? "Not confirmed" : "Nothing";
  const rows: [string, string][] = [
    ["Started", o.finished ? `${o.started}, finished ${o.finished}` : o.started],
    ["Cost", `${o.cost} · ${o.tokens}`],
    ["Steps", `${t.steps}${t.loop ? ` (${t.loop} the agent's own)` : ""}${t.denied ? ` · ${t.denied} not allowed` : ""}${t.failed ? ` · ${t.failed} failed` : ""}`],
    ["Changed", changed],
    ["Left Mini", outside],
  ];
  if (o.lastRecorded && !o.finished) rows.splice(1, 0, ["Last recorded", o.lastRecorded]);
  if (o.grants) rows.push(["Allowed for this task", n(o.grants, "action")]);
  if (t.unclassified) rows.push(["Not classified", n(t.unclassified, "step")]);
  return rows;
}
