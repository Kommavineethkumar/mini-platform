// Labs: A helper's work, told in order (`labsHelperStory`). What became of the plan a helper wrote, as the plan's card and the
// helper's chip over the message box both say it.
import type { UiState } from "../uiState";
import type { AgentNode } from "./family";
import { planSent, type SuggestedPlan } from "./story";

export interface PlanChoice { to: "sent" | "aside"; /** The steps left out, by place. */ off: ReadonlySet<number> }

/** Decided in this window, by the helper's run: kept while the view goes to another helper and back. */
const decided = new Map<string, PlanChoice>();
export const planKey = (node: Pick<AgentNode, "runId" | "id">): string => node.runId ?? node.id;
export function setPlanChoice(key: string, choice: PlanChoice | undefined): void {
  if (choice) decided.set(key, choice); else decided.delete(key);
}
/** Test hook. */
export const forgetPlanChoices = (): void => decided.clear();

/**
 * What became of a helper's plan: sent (from here, or from another window, as the chat shows), set aside here, or still to
 * be looked at (`undefined`). A message that did not go through was not sent.
 */
export function planChoice(s: Pick<UiState, "runs" | "failedSend">, conversationId: string | undefined, node: AgentNode, plan: SuggestedPlan): PlanChoice | undefined {
  const since = node.endedAt ?? node.startedAt;
  for (const r of Object.values(s.runs)) {
    if (!r || r.conversationId !== conversationId || r.startedAt < since) continue;
    const off = planSent(r.prompt, node.name, plan);
    if (off) return { to: "sent", off };
  }
  if (planSent(s.failedSend?.text, node.name, plan)) return undefined;
  return decided.get(planKey(node));
}
