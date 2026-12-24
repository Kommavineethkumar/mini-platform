import type { StartGoal } from "@mini/types";
import { openGoal } from "../../state/startGoals";
import * as store from "../../state/store";

/** Finish setup with what the person came to do: remember it, open the goal's apps and put the keyboard in the first one. False when they cannot open. */
export function leaveToGoal(goal: StartGoal): boolean {
  const welcome = store.layout.value.items.find((i) => i.appId === "core" && i.viewId === "onboarding");
  if (!openGoal(goal)) return false;
  store.finishOnboarding();
  if (welcome) store.closeView(welcome.id);
  store.firstRunFocusAgent.value = true;
  return true;
}
