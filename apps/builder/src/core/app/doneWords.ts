// What a turn has done so far, one short line for each thing, as the engine reports it (`TurnRequest.onDone`). Each is said once it is
// true and never before; what is still being done is the progress line's to say. Pure.
import type { RepairProblem } from "./prompt";
import { problemWords } from "./problemWords";

export const DONE = {
  planned: "Planned what it will do",
  plannedChange: "Planned the change",
  wrote: "Wrote the first version",
  wroteChange: "Wrote the change",
  starts: "Tried it out: it starts",
  checked: "Checked it for mistakes",
  back: "Put back what the change had left out",
  planChecked: "Put right what the plan asked for",
  mended: "Used it like a person would, and put right what did not work",
  looks: "Tidied how it looks",
  easier: "Made it easier to read and to use",
  drew: "Drew its icon",
} as const;

/** What trying it out found, in the words the person sees everywhere else. */
export function foundWords(problems: readonly RepairProblem[]): string {
  const first = problems[0];
  const words = first ? problemWords(first).replace(/\.$/, "") : "something to put right";
  return `Tried it out and found: ${words.charAt(0).toLowerCase()}${words.slice(1)}${problems.length > 1 ? `, and ${problems.length - 1} more` : ""}`;
}
