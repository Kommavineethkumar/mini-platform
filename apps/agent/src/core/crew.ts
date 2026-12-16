// Labs: Crew (app setting `labsCrew`, off by default; Settings › Labs). When the Agent splits a task across sub-agents
// (`delegate_parallel`), the reply shows it as one lead and its crew: the lead's plan, a card per sub-agent that follows
// it live, and the merged summary with what running them at once saved over running them one after another. The person
// also picks how many sub-agents run at once (`crewConcurrency`, 1 to 4), which only ever narrows what the Agent does.
// Read like `labsStain`: only `true` turns it on. Pure: the view and the loop both read from here.
import { MAX_FANOUT_CONCURRENCY } from "./subagents";
import type { FanoutChild, Run, Step, Usage } from "./types";

/** Whether the Crew lab is on in the Agent's saved settings. */
export const crewOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsCrew === true;

/**
 * How many sub-agents of one fan-out run at once while the lab is on: 1 to 4, and 4 (today's limit) for anything
 * missing or unreadable. With the lab off there is no limit of the person's own (`undefined`): the loop keeps its own.
 */
export function crewConcurrency(settings: Record<string, unknown> | null | undefined): number | undefined {
  if (!crewOn(settings)) return undefined;
  return clampConcurrency(settings?.crewConcurrency);
}

/** A concurrency the person chose, clamped to 1 to MAX_FANOUT_CONCURRENCY; anything unreadable is the maximum. */
export function clampConcurrency(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(MAX_FANOUT_CONCURRENCY, Math.max(1, Math.floor(n))) : MAX_FANOUT_CONCURRENCY;
}

/** The choices the card offers. */
export const CONCURRENCY_CHOICES: readonly number[] = Array.from({ length: MAX_FANOUT_CONCURRENCY }, (_, i) => i + 1);

/** Each sub-agent keeps one colour, on its plan line, its rail and its card. Theme tokens, with a fallback. */
export const CREW_COLORS: readonly string[] = [
  "var(--crew-1, #6c9cf6)",
  "var(--crew-2, #b65cd6)",
  "var(--crew-3, #f08a24)",
  "var(--crew-4, #22b07d)",
];
export const crewColor = (i: number): string => CREW_COLORS[((i % CREW_COLORS.length) + CREW_COLORS.length) % CREW_COLORS.length]!;

export type CrewPhase = "queued" | "working" | "retrying" | "returned" | "failed" | "stopped";

const RETRY = /\b(retry|retrying|retried|attempt\s+[2-9])\b/i;

/** Where one sub-agent is, in a word the card can show. A running child whose latest step says it is trying again is retrying. */
export function crewPhase(child: Pick<FanoutChild, "status" | "lastAction">): CrewPhase {
  switch (child.status) {
    case "waiting": return "queued";
    case "done": return "returned";
    case "error": return "failed";
    case "stopped": case "interrupted": return "stopped";
    default: return child.lastAction && RETRY.test(child.lastAction) ? "retrying" : "working";
  }
}

export const PHASE_LABEL: Record<CrewPhase, string> = {
  queued: "Waiting for a free slot",
  working: "Working",
  retrying: "Trying again",
  returned: "Returned",
  failed: "Failed",
  stopped: "Stopped",
};

const ended = (c: Pick<FanoutChild, "status">) => c.status === "done" || c.status === "error" || c.status === "stopped" || c.status === "interrupted";

export type LeadState =
  | { kind: "working"; running: number; queued: number }
  | { kind: "merging" }
  | { kind: "done" }
  | { kind: "stopped" };

/**
 * What the lead is doing: waiting on its crew, writing the summary (every child ended and the reply is still going),
 * done, or stopped. `run` is the lead's own run; without it a finished fan-out reads as done.
 */
export function leadState(step: Pick<Step, "status" | "children">, run?: Pick<Run, "status">): LeadState {
  const kids = step.children ?? [];
  if (step.status === "stopped") return { kind: "stopped" };
  const runEnded = run?.status === "stopped" || run?.status === "interrupted" || run?.status === "error";
  if (kids.some((k) => !ended(k)) || step.status === "running") {
    if (runEnded) return { kind: "stopped" };
    return { kind: "working", running: kids.filter((k) => k.status === "running").length, queued: kids.filter((k) => k.status === "waiting").length };
  }
  if (run && (run.status === "running" || run.status === "waiting")) return { kind: "merging" };
  return runEnded ? { kind: "stopped" } : { kind: "done" };
}

export function leadLabel(s: LeadState): string {
  if (s.kind === "working") return s.running ? `${s.running} working${s.queued ? `, ${s.queued} waiting` : ""}` : s.queued ? `${s.queued} waiting` : "Starting";
  if (s.kind === "merging") return "Writing summary";
  if (s.kind === "done") return "Done";
  return "Stopped";
}

/** Text the lead wrote after its crew reported: the summary that merges what they returned. */
export function crewSummary(run: Pick<Run, "segments" | "steps"> | undefined, stepId: string): string {
  if (!run) return "";
  const at = run.segments.findIndex((s) => s.type === "step" && s.stepId === stepId);
  if (at < 0) return "";
  const out: string[] = [];
  for (const seg of run.segments.slice(at + 1)) {
    // An ordinary helper may precede the prose. A later crew starts its own summary;
    // once the lead has spoken, any later step ends this summary.
    if (seg.type === "step") {
      if (out.length || run.steps.some((step) => step.id === seg.stepId && (step.virtualKind === "fanout" || step.children?.length))) break;
      continue;
    }
    if (seg.type === "text" && seg.text.trim()) out.push(seg.text.trim());
  }
  return out.join("\n\n");
}

export interface CrewStats {
  tokens: number;
  usd: number;
  /** Any part priced from a family estimate rather than a price you set. */
  estimated: boolean;
  /** From the first sub-agent's start to the last one's end (`now` for one still going). */
  wallMs: number;
  /** What it would have taken one after another: every sub-agent's own time added up. */
  sequenceMs: number;
  /** How many times faster running them at once was; 0 when it saved nothing worth saying (under 1.1×). */
  speedup: number;
  returned: number;
  total: number;
}

export type CostOf = (child: FanoutChild, usage: Usage) => { usd: number; unpriced: boolean };

const usageTotal = (u?: Usage) => (u ? u.inputTokens + u.outputTokens : 0);

/** Tokens, cost and time of a fan-out, and what running at once saved. Queued children count for nothing yet. */
export function crewStats(children: readonly FanoutChild[], now: number, costOf: CostOf): CrewStats {
  let tokens = 0;
  let usd = 0;
  let estimated = false;
  let sequenceMs = 0;
  let first = Infinity;
  let last = -Infinity;
  for (const c of children) {
    if (c.tokens) {
      tokens += usageTotal(c.tokens);
      const cost = costOf(c, c.tokens);
      usd += cost.usd;
      estimated ||= cost.unpriced;
    }
    if (c.status === "waiting") continue;
    const end = c.endedAt ?? now;
    sequenceMs += Math.max(0, end - c.startedAt);
    first = Math.min(first, c.startedAt);
    last = Math.max(last, end);
  }
  const wallMs = Number.isFinite(first) ? Math.max(0, last - first) : 0;
  const ratio = wallMs > 0 ? sequenceMs / wallMs : 0;
  return {
    tokens,
    usd,
    estimated,
    wallMs,
    sequenceMs,
    speedup: ratio >= 1.1 ? Math.round(ratio * 10) / 10 : 0,
    returned: children.filter((c) => c.status === "done").length,
    total: children.length,
  };
}

/** "2.9× faster than one after another"; empty when running at once saved nothing worth saying. */
export function speedupLabel(stats: Pick<CrewStats, "speedup">): string {
  return stats.speedup ? `${stats.speedup.toFixed(1)}× faster than one after another` : "";
}

/** A sub-agent's task as a short card title: its first sentence or clause, cut at a word. */
export function crewTitle(task: string, max = 42): string {
  const one = task.replace(/\s+/g, " ").trim();
  const first = one.split(/(?<=[.!?;:])\s/)[0] ?? one;
  if (first.length <= max) return first.replace(/[.;:]$/, "");
  const cut = first.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[,.;:]$/, "")}…`;
}

/** What "Copy summary" puts on the clipboard: the summary, then each sub-agent's own one-line result. */
export function copyText(summary: string, children: readonly Pick<FanoutChild, "task" | "status" | "summary">[]): string {
  const lines = children.map((c) => `- ${crewTitle(c.task, 80)}: ${c.summary?.trim() || PHASE_LABEL[crewPhase({ status: c.status })]}`);
  return [summary.trim(), lines.length ? `Sub-agents:\n${lines.join("\n")}` : ""].filter(Boolean).join("\n\n");
}
