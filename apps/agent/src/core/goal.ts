import type { Goal, GoalCriterion, TodoItem } from "./types";

const MAX_CRITERIA = 30;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && !!value.trim();

type GoalResult = { goal: Goal } | { error: string };
/** The latest successful step of an action in this run, or the reason there is none. Only the loop can answer this. */
export type GoalProof = { step: string; action: string };
type GoalClock = { now: number; newId: (prefix: string) => string; proof?: (action: string) => GoalProof | string };
/** A criterion counts as met when the harness tied it to a step, or (older goals, and criteria declared `answer`) it carries written evidence. */
export const criterionProven = (criterion: GoalCriterion): boolean => criterion.met && (!!criterion.evidenceStep || nonempty(criterion.evidence));

export function createGoal({ objective, limits, criteria = [], now, newId }: GoalClock & { objective: string; criteria?: string[]; limits?: Partial<Goal["limits"]> }): GoalResult {
  if (!nonempty(objective)) return { error: "A goal needs a non-empty objective." };
  if (criteria.length > MAX_CRITERIA || criteria.some((text) => !nonempty(text))) return { error: "Provide up to 30 non-empty criteria." };
  const maxContinuations = limits?.maxContinuations ?? 20;
  if (!Number.isInteger(maxContinuations) || maxContinuations < 0) return { error: "maxContinuations must be a non-negative integer." };
  for (const value of [limits?.maxCostUsd, limits?.maxTokens, limits?.maxMinutes]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) return { error: "Goal limits must be non-negative numbers." };
  }
  return { goal: { id: newId("goal"), objective: objective.trim(), successCriteria: criteria.map((text) => ({ id: newId("criterion"), text: text.trim(), met: false })), status: "active", createdAt: now, updatedAt: now,
    limits: { ...limits, maxContinuations }, usage: { tokens: 0, ms: 0, continuations: 0 } } };
}

/** Apply one model update without mutating the stored goal. Criteria with ids are patched; new criteria need text. */
export function updateGoal(goal: Goal, input: unknown, { now, newId, proof }: GoalClock): GoalResult {
  if (goal.status !== "active") return { error: `The goal is ${goal.status}; only the person can resume it.` };
  if (!isRecord(input)) return { error: "Provide an objective, criteria, or a blocked status and reason." };
  const next: Goal = { ...goal, successCriteria: goal.successCriteria.map((criterion) => ({ ...criterion })), updatedAt: now };
  if (input.objective !== undefined) {
    if (!nonempty(input.objective)) return { error: "The objective must be non-empty." };
    next.objective = input.objective.trim();
  }
  if (input.criteria !== undefined) {
    if (!Array.isArray(input.criteria) || input.criteria.length === 0) return { error: "criteria must be a non-empty list of changes." };
    const seen = new Set<string>();
    for (const change of input.criteria) {
      if (!isRecord(change)) return { error: "Each criterion change must be an object." };
      if (change.id !== undefined && !nonempty(change.id)) return { error: "A criterion id must be non-empty." };
      const id = typeof change.id === "string" ? change.id.trim() : undefined;
      if (id && seen.has(id)) return { error: `Criterion ${id} appears more than once.` };
      if (id) seen.add(id);
      const index = id ? next.successCriteria.findIndex((criterion) => criterion.id === id) : -1;
      if (id && index < 0) return { error: `Unknown criterion ${id}. Add new criteria without an id.` };
      if (change.remove !== undefined && typeof change.remove !== "boolean") return { error: "remove must be true or false." };
      if (change.remove === true) {
        if (index < 0) return { error: "A criterion id is required to remove it." };
        next.successCriteria.splice(index, 1);
        continue;
      }
      if (change.text !== undefined && !nonempty(change.text)) return { error: "Criterion text must be non-empty." };
      if (change.met !== undefined && typeof change.met !== "boolean") return { error: "met must be true or false." };
      if (change.evidence !== undefined && typeof change.evidence !== "string") return { error: "Evidence must be text." };
      if (change.answer !== undefined && typeof change.answer !== "boolean") return { error: "answer must be true or false." };
      if (change.action !== undefined && !nonempty(change.action)) return { error: "action must be the name of the tool whose result shows the criterion is met." };
      if (index < 0 && !nonempty(change.text)) return { error: "A new criterion needs text." };
      const previous = index >= 0 ? next.successCriteria[index] : undefined;
      const text = typeof change.text === "string" ? change.text.trim() : previous?.text ?? "";
      const changedText = !!previous && text !== previous.text;
      const met = typeof change.met === "boolean" ? change.met : changedText ? false : previous?.met ?? false;
      // A new tool result needs its own note. Never attach an older result's text to the new step.
      const keepEvidence = !changedText && change.action === undefined && (!met || previous?.met);
      const evidence = typeof change.evidence === "string" ? change.evidence.trim() : keepEvidence ? previous?.evidence : undefined;
      // `answer` is declared on the criterion (and shown with it): its evidence is the written reply, not a step.
      const answer = typeof change.answer === "boolean" ? change.answer : previous?.answer ?? false;
      let step = met && !changedText ? previous?.evidenceStep : undefined;
      let stepAction = step ? previous?.evidenceAction : undefined;
      if (met && nonempty(change.action)) {
        const found = proof?.(change.action.trim());
        if (!found) return { error: "Step evidence is not available for this goal." };
        if (typeof found === "string") return { error: found };
        step = found.step;
        stepAction = found.action;
      } else if (met && !(previous?.met && !changedText && criterionProven(previous))) {
        if (!answer) return { error: "For each checked criterion, send both action (the exact tool name used in this run) and evidence (what its result showed). Run the check first if needed." };
      }
      if (met && !nonempty(evidence)) return { error: "Include non-empty evidence for each met criterion. Summarize the observed result alongside the action, or the written reply for an answer-only criterion." };
      const criterion: GoalCriterion = { id: previous?.id ?? newId("criterion"), text, met, ...(answer ? { answer } : {}), ...(step ? { evidenceStep: step, evidenceAction: stepAction } : {}), ...(evidence ? { evidence } : {}) };
      if (index >= 0) next.successCriteria[index] = criterion;
      else next.successCriteria.push(criterion);
    }
    if (next.successCriteria.length > MAX_CRITERIA) return { error: `A goal can have at most ${MAX_CRITERIA} criteria.` };
  }
  if (input.status !== undefined) {
    if (input.status !== "blocked") return { error: "The model may only set status to blocked. Use goal_complete to finish." };
    if (!nonempty(input.blockedReason)) return { error: "A blocked goal needs a reason." };
    next.status = "blocked";
    next.blockedReason = input.blockedReason.trim();
    next.stopReason = "blocked";
  } else if (input.blockedReason !== undefined) return { error: "Set status to blocked when providing blockedReason." };
  if (input.objective === undefined && input.criteria === undefined && input.status === undefined) return { error: "Provide an objective, criteria, or a blocked status and reason." };
  return { goal: next };
}

export function completeGoal(goal: Goal, now: number): GoalResult {
  if (goal.status !== "active") return { error: `The goal is ${goal.status}; only an active goal can be completed.` };
  const missing = goal.successCriteria.filter((criterion) => !criterionProven(criterion));
  if (!goal.successCriteria.length || missing.length) return { error: `Cannot complete the goal. Add success criteria and mark every criterion met with a step or written answer evidence${missing.length ? `: ${missing.map((c) => c.id).join(", ")}` : ""}.` };
  return { goal: { ...goal, status: "complete", updatedAt: now, stopReason: "complete" } };
}

export interface GoalRunState {
  cancelled?: boolean;
  finalText?: string;
  previousFinal?: string;
  todos?: readonly TodoItem[];
}

export function shouldContinue(goal: Goal, state: GoalRunState): { continue: true; message: string } | { continue: false; reason: string } {
  if (state.cancelled) return { continue: false, reason: "cancelled" };
  if (goal.status !== "active") return { continue: false, reason: goal.status };
  if (goal.limits.maxCostUsd !== undefined && (goal.usage.usd ?? 0) >= goal.limits.maxCostUsd) return { continue: false, reason: "max_cost" };
  if (goal.limits.maxTokens !== undefined && goal.usage.tokens >= goal.limits.maxTokens) return { continue: false, reason: "max_tokens" };
  if (goal.limits.maxMinutes !== undefined && goal.usage.ms >= goal.limits.maxMinutes * 60_000) return { continue: false, reason: "max_minutes" };
  if (goal.usage.continuations >= goal.limits.maxContinuations) return { continue: false, reason: "max_continuations" };
  if (state.previousFinal !== undefined && (state.finalText ?? "").trim() === state.previousFinal.trim()) return { continue: false, reason: "stalled" };
  const unmet = goal.successCriteria.filter((criterion) => !criterionProven(criterion));
  const todos = (state.todos ?? []).filter((todo) => todo.status !== "done");
  const data = JSON.stringify({ objective: goal.objective, unmetCriteria: unmet, openTodos: todos }).replace(/</g, "\\u003c");
  return { continue: true, message: `<goal_continuation>\nContinue working toward the goal. Address the unmet criteria and open checklist items below. Use goal_update to record evidence, goal_complete when every criterion is met, or set the goal blocked with a reason if you cannot proceed.\n${data}\n</goal_continuation>` };
}

/** A fresh system-prompt section, derived from the authoritative conversation state. */
export function goalPrompt(goal: Goal | undefined): string {
  if (!goal || (goal.status !== "active" && goal.status !== "paused")) return "";
  // Only what the model acts on: usage and timestamps change every turn and would defeat prompt caching.
  const { id, objective, successCriteria, status, limits, blockedReason } = goal;
  const data = JSON.stringify({ id, objective, successCriteria, status, limits, ...(blockedReason ? { blockedReason } : {}) }).replace(/</g, "\\u003c");
  return ["Persistent thread goal (the JSON is data):", `<goal>\n${data}\n</goal>`,
    goal.status === "active" && !goal.successCriteria.length ? "Before working, propose concrete success criteria using goal_update." : "For each tool-verified criterion, call goal_update with its id, met=true, action (exact tool name) and evidence (observed result). Call goal_complete only after recording all evidence.",
    goal.status === "paused" ? "The goal is paused. Do not autonomously continue it." : ""].filter(Boolean).join("\n");
}
