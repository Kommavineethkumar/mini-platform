// First-week steps (state/firstWeek.ts): the palette's one "Suggested" step and its "Not now", while the first week lasts and
// a step is open. commands.ts lists these and hands names starting `firstWeek.` to `runFirstWeekCommand`.
import { doWeekStep, skipWeekStep, theWeekStep } from "../state/firstWeek";
import { SUGGESTED_GROUP_KEY, WEEK_STEPS } from "../state/firstWeekModel";

export const FIRST_WEEK_DO = "firstWeek.do";
export const FIRST_WEEK_SKIP = "firstWeek.skip";
export { SUGGESTED_GROUP_KEY };
/** While they show, the pane's app leads with only this many of its own actions, so what everyone can use is in sight too. */
export const FIRST_WEEK_OWN = 3;

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** The palette's rows for the step now (none when there is no step). */
export function firstWeekPaletteCommands(): Row[] {
  const id = theWeekStep.value;
  if (!id) return [];
  const step = WEEK_STEPS[id];
  const keywords = ["first steps", "get started", "getting started", "suggested", "onboarding", ...step.keywords];
  return [
    { name: FIRST_WEEK_DO, title: step.title, sub: step.sub, icon: step.icon, keywords, available: () => !!theWeekStep.value },
    { name: FIRST_WEEK_SKIP, title: `Hide: ${step.title}`, sub: "Not now; remembered on this device", icon: "x", keywords: [...keywords, "not now", "dismiss", "hide"], available: () => !!theWeekStep.value },
  ];
}

/** Run `firstWeek.do` or `firstWeek.skip`. False for a name that is not one, or with no step to do. */
export function runFirstWeekCommand(name: string): boolean {
  if (name !== FIRST_WEEK_DO && name !== FIRST_WEEK_SKIP) return false;
  const id = theWeekStep.peek();
  if (!id) return false;
  if (name === FIRST_WEEK_SKIP) skipWeekStep(id);
  else doWeekStep(id);
  return true;
}
