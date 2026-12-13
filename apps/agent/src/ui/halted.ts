// AGT-09 · The "Halted safely" card: what a stopped (or paused) run finished and what it left, worked out from the run's
// own record. It only reads the run: nothing here starts, stops or changes anything.
// Round two hundred and forty-five: where numbers are masked (HaltedCard under `NumbersMasked`, or in the thread), every
// step title, item, sub-task and reason the words name goes through `mask` before a quote cuts it, so a card or routing
// number shows masked; the run and its steps are never changed.
import { changesMade } from "../core/unresolved";
import type { Run, Step } from "../core/types";
import { stepTitleMasked } from "./numbersShown";

/** What a halted run left in words, for the card in the thread and on the run page. */
export interface HaltedSummary {
  /** "Halted safely", or "Halted" when a step that may change something was cut off or did not settle. */
  title: string;
  /** Why it halted, in one sentence. */
  why: string;
  /** What it finished last and where it stopped. */
  where: string;
  /** "5 of 11 checklist items are done; 6 are left.", from the plan, checklist or batch it was working through. */
  counts?: string;
  /** The open items of that plan, checklist or batch (the first few). */
  left: string[];
  /** How many more open items there are than `left` shows. */
  more: number;
  /** "What went through: Move a file (5), Write a note." */
  made?: string;
  /** Steps cut off or not settled, each as a sentence: these are why the title drops "safely". */
  unsure: string[];
}

/** What the card counts through: a plan's steps, the model's checklist, or the sub-tasks of a parallel batch. */
interface Batch {
  noun: [string, string];
  items: { text: string; state: "done" | "failed" | "left" }[];
}

const quote = (s: string, max = 80) => {
  const t = s.trim().replace(/\s+/g, " ");
  return `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`;
};
const count = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;
const is = (n: number) => (n === 1 ? "is" : "are");

/** Steps the person would count: calls the run made, without its own plans, reviews and questions. */
function workSteps(run: Run): Step[] {
  return run.steps.filter((s) => s.kind === "tool" && s.virtual !== "plan" && s.virtual !== "review" && s.virtual !== "ask");
}

/**
 * The batch the run was working through, if its record holds one. An approved plan the run carried out comes first (a
 * plan-mode run's plan is its answer, not work it was doing), then the model's checklist, then the last parallel batch of
 * sub-agents. Undefined when there is nothing to count.
 */
export function haltedBatch(run: Run): Batch | undefined {
  const plan = run.plan;
  if (plan?.steps.length && run.interactionMode !== "plan" && (plan.status === "approved" || plan.status === "executing" || plan.status === "completed")) {
    return { noun: ["plan step", "plan steps"], items: plan.steps.map((s) => ({ text: s.text, state: s.status === "done" ? "done" : "left" })) };
  }
  if (run.todo?.length) {
    return { noun: ["checklist item", "checklist items"], items: run.todo.map((t) => ({ text: t.text, state: t.status === "done" ? "done" : "left" })) };
  }
  const fan = [...run.steps].reverse().find((s) => s.virtualKind === "fanout" && s.children?.length);
  if (fan?.children) {
    return { noun: ["sub-task", "sub-tasks"], items: fan.children.map((k) => ({ text: k.task, state: k.status === "done" ? "done" : k.status === "error" ? "failed" : "left" })) };
  }
  return undefined;
}

/** Why the run halted, from its status and the reason the loop recorded (core/loop.ts `finish`). */
export function haltedWhy(run: Run): string {
  if (run.status !== "stopped") return run.takenOver ? "You took it over. It holds until you hand it back." : "Paused. It holds before its next step until you resume it.";
  switch (run.reason) {
    case "max_steps": return `Reached the step limit (${run.maxSteps} steps).`;
    case "budget": return run.budget ? `Stopped at the token budget (${run.budget.toLocaleString("en-US")} tokens).` : "Stopped at the token budget.";
    case "cost_budget": case "max_cost": return "Stopped at the cost budget.";
    case "max_tokens": return "Stopped at the goal's token limit.";
    case "max_minutes": return "Stopped at the goal's time limit.";
    case "max_continuations": return "Stopped at the goal's limit on carrying on by itself.";
    case "stalled": case "no_progress": return "Stopped because it was not making progress.";
    case "output_limit": return "Stopped: the model's reply was cut off at its length limit.";
    case "refusal": return "Stopped: the model declined to go on.";
    case "cleared": return "Stopped: its goal was cleared.";
    default: return "Stopped before it finished.";
  }
}

/** Text as it is shown: as written, or (where numbers are masked) with each card or routing number masked. */
type Shown = (text: string) => string;
const asWritten: Shown = (text) => text;

/**
 * A step's title as the card names it: as written, or, where numbers are masked, through `mask`, with a sub-agent's title
 * the engine cut part way through a number shown with the digits left of it hidden (round two hundred and fifty-one,
 * `stepTitleMasked`).
 */
const titleOf = (s: Step, mask: Shown): string => (mask === asWritten ? s.title : stepTitleMasked(s, mask));

/** A step the stop may have caught half way, as a sentence; undefined for one that can have changed nothing. */
function unsureLine(s: Step, mask: Shown): string | undefined {
  if (s.kind !== "tool" || s.simulated || s.blocked || s.virtual) return undefined;
  const title = quote(titleOf(s, mask));
  if (s.status === "ok" && s.unsettled) return `${title} was started and did not confirm it took effect; it may still.`;
  if (s.status !== "stopped" || !s.risk || s.risk === "read") return undefined;
  // A stop while it waited for approval says what became of the request (core/loop.ts `execTool`).
  if (s.request && s.error) return `${title}: ${mask(s.error)}`;
  return `${title} was going when it stopped and may not have finished.`;
}

/**
 * The card's words for a stopped run, or a live one that holds paused. Undefined for any other run. `mask` is applied to
 * every step title, plan step, checklist item, sub-task and reason before it is quoted or cut (round two hundred and
 * forty-five); by default they are as written.
 */
export function haltedSummary(run: Run, shown = 3, mask: Shown = asWritten): HaltedSummary | undefined {
  const paused = (run.status === "running" || run.status === "waiting") && !!run.paused;
  if (run.status !== "stopped" && !paused) return undefined;
  const steps = workSteps(run);
  const finished = steps.filter((s) => s.status === "ok" && !s.unsettled);
  const unsettled = steps.some((s) => s.status === "ok" && s.unsettled);
  const last = finished[finished.length - 1];
  const cut = steps.filter((s) => s.status === "stopped");
  const batch = haltedBatch(run);

  // Where it stopped: the last step that finished, and (when nothing else can be counted) its number among the run's steps.
  const at = last ? steps.indexOf(last) + 1 : 0;
  const before = paused ? "is holding before the next step" : "stopped before the next step";
  let where: string;
  if (!steps.length) where = paused ? "It is holding before its first step." : "It stopped before it took any step.";
  else if (unsettled) {
    where = last ? `The last confirmed step was step ${at} of ${steps.length}, ${quote(titleOf(last, mask))}.` : "No step was confirmed complete.";
  }
  else if (!last) {
    const stop = cut[0] ?? steps[steps.length - 1];
    where = paused ? "No step has finished yet; it is holding before its next step." : `No step finished. It stopped at step ${steps.indexOf(stop) + 1}, ${quote(titleOf(stop, mask))}.`;
  }
  else if (batch) where = `It finished ${quote(titleOf(last, mask))} and ${before}.`;
  else where = `It finished step ${at} of ${steps.length}, ${quote(titleOf(last, mask))}, and ${before}.`;
  if (!batch && last && cut.length && !paused) where += ` It was stopped during step ${steps.indexOf(cut[0]) + 1}, ${quote(titleOf(cut[0], mask))}.`;

  let counts: string | undefined;
  let open: string[] = [];
  if (batch) {
    const done = batch.items.filter((i) => i.state === "done").length;
    const failed = batch.items.filter((i) => i.state === "failed").length;
    const left = batch.items.filter((i) => i.state === "left");
    open = left.map((i) => mask(i.text));
    counts = `${done} of ${count(batch.items.length, batch.noun)} ${is(done)} done${failed ? `, ${failed} failed` : ""}; ${left.length} ${is(left.length)} left.`;
  }
  const made = changesMade(run.steps).map(mask);
  const unsure = steps.map((s) => unsureLine(s, mask)).filter((x): x is string => !!x);
  return {
    title: unsure.length ? "Halted" : "Halted safely",
    why: haltedWhy(run),
    where,
    counts,
    left: open.slice(0, shown),
    more: Math.max(0, open.length - shown),
    made: made.length ? `What went through: ${made.slice(0, 5).join(", ")}${made.length > 5 ? ` and ${made.length - 5} more` : ""}.` : undefined,
    unsure,
  };
}
