// After the job: the result held against the plan, step by step, saying plainly what was not done. The agent gives its account
// with `check_plan`; Mini holds every "done" in it against what the run recorded (`doubts`), and writes the account itself
// (`closeUnchecked`) when the agent gives none. Pure, no I/O. Design: docs/design/agent-plan-first.md.
import { checkedWords } from "./change-held";
import { plainFailure } from "./failureWords";
import type { PlanArtifact, PlanOutcome, PlanStep, Step } from "./types";

const OUTCOMES: readonly PlanOutcome[] = ["done", "partly", "not_done"];
const NOTE_MAX = 240;
const line = (v: unknown, n = NOTE_MAX): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

export interface CheckedStep { id: string; outcome: PlanOutcome; note?: string }

/** A `check_plan` call as one entry for each step, or the problem in words. */
export function parsePlanCheck(input: unknown, plan: Pick<PlanArtifact, "steps">): { steps: CheckedStep[] } | { error: string } {
  const list = (input as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(list)) return { error: "steps must be a list with one entry for each step of the plan." };
  const out = new Map<string, CheckedStep>();
  for (const r of list as Record<string, unknown>[]) {
    const id = line(r?.id, 40), outcome = r?.outcome as PlanOutcome, note = line(r?.note);
    if (!plan.steps.some((s) => s.id === id)) return { error: `There is no step "${id}" in the plan.` };
    if (!OUTCOMES.includes(outcome)) return { error: `outcome must be one of ${OUTCOMES.join(", ")}.` };
    if (outcome !== "done" && !note) return { error: `Say in note what is missing from step ${id}, and why.` };
    out.set(id, { id, outcome, ...(note ? { note } : {}) });
  }
  const missing = plan.steps.filter((s) => !out.has(s.id)).map((s) => s.id);
  if (missing.length) return { error: `Every step needs an entry. Missing: ${missing.join(", ")}.` };
  return { steps: plan.steps.flatMap((s) => out.get(s.id) ?? []) };
}

/**
 * What speaks against "done": the changes made for a step that were refused, failed, were never confirmed or came out
 * other than asked (core/change-held.ts), and did not go through afterwards. `unresolved` are the run's such steps (core/unresolved.ts), each with the plan step it was made for.
 */
export function doubts(unresolved: readonly Step[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of unresolved) {
    if (s.cause?.kind !== "plan_step" || !s.cause.ref || out.has(s.cause.ref)) continue;
    const why = s.status === "error" ? line(plainFailure(s.error).replace(/\.$/, ""), 160) : "";
    out.set(s.cause.ref, s.status === "denied" ? `“${line(s.title, 80)}” was not allowed.`
      : s.status === "ok" && s.check && !s.unsettled ? `“${line(s.title, 80)}”: ${line(checkedWords(s.check), 160)}.`
      : s.status === "ok" ? `“${line(s.title, 80)}” was never confirmed.`
      : `“${line(s.title, 80)}” did not work${why ? `: ${why}` : ""}.`);
  }
  return out;
}

/** What the model reads when it calls a step done that the record speaks against. Said once; what it says next stands, with the doubt beside it. */
export function doubtNote(plan: Pick<PlanArtifact, "steps">, steps: readonly CheckedStep[], against: ReadonlyMap<string, string>): string {
  const wrong = steps.filter((s) => s.outcome === "done" && against.has(s.id));
  if (!wrong.length) return "";
  return `Not saved yet. Mini's record does not match "done" for: ${wrong.map((s) => `${s.id} (${line(plan.steps.find((x) => x.id === s.id)?.text, 80)}): ${against.get(s.id)}`).join(" ")} Look again: finish it now, or call check_plan again and say what is not done. If it was done another way, say how in note.`;
}

/** The plan with its account: every step says what came of it, and the plan is over. */
export function closeChecked(plan: PlanArtifact, steps: readonly CheckedStep[], against: ReadonlyMap<string, string>, now: number, by: "agent" | "mini" = "agent"): PlanArtifact {
  return {
    ...plan,
    status: "completed",
    check: { at: now, by },
    steps: plan.steps.map((s): PlanStep => {
      const c = steps.find((x) => x.id === s.id);
      if (!c) return s;
      const { note: _note, doubt: _doubt, ...rest } = s;
      const doubt = c.outcome === "done" ? against.get(s.id) : undefined;
      return { ...rest, outcome: c.outcome, status: c.outcome === "done" ? "done" : "blocked", ...(c.note ? { note: c.note } : {}), ...(doubt ? { doubt } : {}) };
    }),
  };
}

/** The account from Mini's own record, when the agent gave none: a step nobody marked done was not done, as far as Mini knows. */
export function closeUnchecked(plan: PlanArtifact, against: ReadonlyMap<string, string>, now: number): PlanArtifact {
  return closeChecked(plan, plan.steps.map((s): CheckedStep => (s.status === "done"
    ? { id: s.id, outcome: "done" }
    : { id: s.id, outcome: "not_done", note: s.note || (s.status === "in_progress" ? "Started, and not marked as finished." : "The agent did not say it did this.") })), against, now, "mini");
}

/** What the model is told when it ends its reply with the plan still open. */
export function planOpenNote(plan: Pick<PlanArtifact, "steps">): string {
  const open = plan.steps.filter((s) => s.status !== "done").map((s) => s.id);
  return `You stopped, but the result is not checked against the plan yet${open.length ? ` (not marked done: ${open.join(", ")})` : ""}. Carry on with what is left, or look at the result and call check_plan with one honest entry for each step. Then give your final answer, and say plainly what was not done.`;
}

export const stepsNotDone = (plan: Pick<PlanArtifact, "steps">): PlanStep[] => plan.steps.filter((s) => (s.outcome ? s.outcome !== "done" : s.status !== "done"));

/** "4 of 5 steps done". */
export function checkWords(plan: Pick<PlanArtifact, "steps">): string {
  const n = plan.steps.length, left = stepsNotDone(plan).length;
  return left ? `${n - left} of ${n} steps done` : n === 1 ? "Done" : `All ${n} steps done`;
}

/** What is left of a plan, as a plan of its own to start: the steps not done, under the ids they had. */
export function restOf(plan: PlanArtifact, o: { id: string; now: number }): PlanArtifact | undefined {
  const left = stepsNotDone(plan);
  if (!left.length) return undefined;
  const { check: _c, before: _b, edited: _e, approvedAt: _a, ...rest } = plan;
  return { ...rest, id: o.id, status: "draft", createdAt: o.now, steps: left.map(({ outcome: _o, note: _n, doubt: _d, ...s }) => ({ ...s, status: "pending" as const })) };
}
