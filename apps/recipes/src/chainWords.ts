// What a routine that runs after another recipe waits for, and how that reads (chain.ts has the rules). Apart from chain.ts, so
// core.ts can use it: nothing is imported here but the event's name.
import type { Routine } from "./core";
import { FINISHED } from "./events";

/** What a routine that waits for another recipe waits for: a recipe, however it is run, or only one routine. */
export interface AfterRef {
  recipeId?: string;
  routineId?: string;
  /** Its name, as it is now when routines are listed. */
  title: string;
  /** Also when it did not work. Absent: only when it worked. */
  evenIfFailed?: true;
  /** It was deleted (set when routines are listed, never by a save). */
  gone?: true;
}
export const waitsFor = (r: Pick<Routine, "triggerOnEvent" | "after">): AfterRef | undefined => (r.triggerOnEvent === FINISHED ? r.after : undefined);
/** "After “Tidy a folder”", or nothing for a routine that waits for something else. */
export function afterWords(r: Pick<Routine, "triggerOnEvent" | "after">): string {
  const a = waitsFor(r);
  if (!a) return "";
  return `After “${a.title || "another recipe"}”${a.gone ? ", which was deleted" : a.evenIfFailed ? ", also when it fails" : ""}`;
}
