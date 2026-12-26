// A task written where one is chosen for a teammate: getting them started (FirstDayDialog.tsx), and getting ready for somebody who is coming
// (ComingDialog.tsx). In a board with none free it is all there is.
import { Field } from "@mini/kit";
import { TASK_TITLE_MAX } from "../state/itemTask";

/** In the list of tasks: one that is written here. */
export const WRITE = "write";
/** The name as it goes on the board. */
export const taskName = (typed: string): string => typed.replace(/\s+/g, " ").trim();

/** It does not take the keyboard by itself: the arrow keys go through the choices above it. `none`: the board has no free one. `goes`: where this one goes. */
export function WriteTask({ value, onInput, none, goes, busy }: { value: string; onInput: (v: string) => void; none: boolean; goes: string; busy: boolean }) {
  return <Field ariaLabel="What is the task" placeholder="What is the task" value={value} disabled={busy} onInput={(v) => onInput(v.slice(0, TASK_TITLE_MAX))} hint={`${none ? "The board has no free task. " : ""}${goes}`} />;
}
