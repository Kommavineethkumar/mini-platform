// What a team is working toward in a workspace or project (docs/design/project-starters.md, "Goals"), in words. What a goal may hold and
// how far it is are in sdk/types/teamGoals.ts, which Platform tools read goals with too. Pure. What is read and written is goalsStore.ts;
// the dialog is frame/GoalsDialog.tsx, the rows on Home frame/HomeGoals.tsx.
import type { Far, Goal } from "@mini/types/teamGoals";
import { dayFromKey, dayKey } from "./starterSets";
import { dayWords } from "./storySoFar";

export * from "@mini/types/teamGoals";

/** "3 of 7 done", "None of 7 done yet", "All 7 done". */
export const farWords = ({ done, total }: Pick<Far, "done" | "total">): string =>
  !total ? "No work linked yet" : done === 0 ? (total === 1 ? "Not done yet" : `None of ${total} done yet`) : done < total ? `${done} of ${total} done` : total === 1 ? "Done" : `All ${total} done`;
export const isLate = (g: Pick<Goal, "day" | "reached">, now: number): boolean => !g.reached && !!g.day && g.day < dayKey(now);
/** Today, Tomorrow and Yesterday inside a sentence. A weekday keeps its capital. */
/** A day in the middle of a sentence. */
export const inside = (s: string): string => (/^(Today|Tomorrow|Yesterday)$/.test(s) ? s.toLowerCase() : s);
export function dueWords(g: Pick<Goal, "day" | "reached">, now: number): string {
  if (g.reached) return `Reached ${inside(dayWords(new Date(g.reached), now))}`;
  const d = g.day ? dayFromKey(g.day) : null;
  return d ? `${isLate(g, now) ? "Was due" : "Due"} ${inside(dayWords(d, now))}` : "";
}
