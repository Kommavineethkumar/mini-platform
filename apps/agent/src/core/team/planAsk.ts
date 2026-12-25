// A plan the agent shows before it starts, as a question to the person's team. Teammates say what they would do; only the person
// starts it. What goes is the plan's name, its steps and its risks, never the files or the checks under "Technical details".
// docs/design/agent-shared-chats.md
import { hash32 } from "../skillHints";
import type { Conversation, PlanArtifact } from "../types";
import { ASK_CHARS } from "./asks";
import { cleanLine, cutTo } from "./shared";

export const PLAN_CHOICES = ["I'd start it", "I'd change something first"] as const;
const STEP = "plan:";
/** Whether a question in the room is about a plan, by the choices it gives. It only changes how the question is introduced. */
export const aboutPlan = (ask: { choices?: readonly string[] }): boolean => ask.choices?.length === PLAN_CHOICES.length && PLAN_CHOICES.every((c, i) => ask.choices?.[i] === c);
/** What this device notes a question was about, in place of the agent's step. */
export const planStep = (plan: Pick<PlanArtifact, "id">): string => STEP + plan.id;
/** The plan as it reads. A changed one can be asked about again. */
export const planMark = (plan: Pick<PlanArtifact, "title" | "steps" | "risks">): string =>
  hash32(JSON.stringify([plan.title, (plan.steps ?? []).map((s) => s.text), plan.risks ?? []])).toString(36);

/** The question, short enough to send: long steps are cut first, then the last ones are only counted. */
export function planQuestion(plan: Pick<PlanArtifact, "title" | "steps" | "risks">): string {
  const steps = (plan.steps ?? []).flatMap((s) => cleanLine(s.text, 500) || []), risks = (plan.risks ?? []).flatMap((r) => cleanLine(r, 300) || []);
  const cut = (text: string, max: number) => text.length > max ? `${cutTo(text, max - 1).trimEnd()}…` : text;
  const write = (max: number, some: number) => [
    `Would you start this plan? ${cut(cleanLine(plan.title, 300) || "Plan", 160)}`,
    [...steps.slice(0, some).map((s, i) => `${i + 1}. ${cut(s, max)}`), ...(some < steps.length ? [`And ${steps.length - some} more.`] : [])].join("\n"),
    risks.length ? ["Know before it starts:", ...risks.slice(0, 5).map((r) => `- ${cut(r, max)}`), ...(risks.length > 5 ? [`- And ${risks.length - 5} more.`] : [])].join("\n") : "",
  ].filter(Boolean).join("\n\n");
  for (const max of [500, 200, 90]) if (write(max, steps.length).length <= ASK_CHARS) return write(max, steps.length);
  for (let some = steps.length - 1; some > 0; some--) if (write(90, some).length <= ASK_CHARS) return write(90, some);
  return cutTo(write(90, 1), ASK_CHARS);
}

/** Whether what was asked about is decided: started, not used, sent back, or left behind by a later message. Undefined when this chat can't tell. */
export function planDecided(step: string, chat: Pick<Conversation, "activePlan" | "lastRunId">, runs: readonly { id: string; plan?: Pick<PlanArtifact, "id"> }[]): boolean | undefined {
  if (!step.startsWith(STEP)) return undefined;
  const id = step.slice(STEP.length), now = chat.activePlan, from = runs.find((r) => r.plan?.id === id);
  if (now?.id !== id || now.status !== "draft") return true;
  return !!from && chat.lastRunId !== undefined && chat.lastRunId !== from.id;
}
