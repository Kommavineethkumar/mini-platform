import type { Conversation, Goal } from "./types";
export interface StepCause { kind: "plan_step" | "goal_criterion" | "todo" | "hook" | "rule" | "user" | "continuation" | "child" | "schedule" | "resume"; ref?: string; text?: string }
export function toolCause(conv: Conversation): StepCause | undefined {
  const plan = conv.activePlan?.steps.find((s) => s.status === "in_progress");
  if (plan) return { kind: "plan_step", ref: plan.id, text: plan.text };
  const todo = conv.todo?.find((s) => s.status === "in_progress");
  if (todo) return { kind: "todo", ref: todo.id, text: todo.text };
}
export class GoalNotices {
  private previous = "";
  constructor(goal?: Goal) { this.previous = goal ? `${goal.id}:${goal.status}:${goal.stopReason ?? ""}` : ""; }
  next(goal?: Goal) {
    const key = goal ? `${goal.id}:${goal.status}:${goal.stopReason ?? ""}` : "";
    if (key === this.previous) return;
    this.previous = key;
    if (!goal || !(goal.status === "complete" || goal.status === "blocked" || /^(max_|stalled|cost_budget|budget|no_progress)/.test(goal.stopReason ?? ""))) return;
    return { kind: "goal", status: goal.status, stopReason: goal.stopReason, objective: goal.objective };
  }
}
