// What the plan's card can do in a chat, over the controller: the thread and the inspector's Plan section offer the same. An
// action the controller does not have (a stand-in in a test, an older one) is not offered.
import { errMessage } from "../core/session";
import type { Controller } from "./controller";
import type { PlanActions } from "./PlanCard";

export function planActions(c: Controller, chatId: string): PlanActions {
  const say = (p: Promise<boolean>) => p.catch((e: unknown) => { c.set({ error: errMessage(e) }); return false; });
  const has = (name: "approvePlan" | "editPlan" | "revisePlan" | "dropPlan" | "finishPlan") => typeof c[name] === "function";
  return {
    ...(has("approvePlan") ? { start: (plan, mode) => say(c.approvePlan(chatId, plan, mode)) } : {}),
    ...(has("editPlan") ? { edit: (plan, rows) => say(c.editPlan(chatId, plan, rows)) } : {}),
    ...(has("revisePlan") ? { revise: (plan, words) => say(c.revisePlan(chatId, plan, words)) } : {}),
    ...(has("dropPlan") ? { drop: (plan) => say(c.dropPlan(chatId, plan)) } : {}),
    ...(has("finishPlan") ? { finish: (plan) => say(c.finishPlan(chatId, plan)) } : {}),
  };
}
