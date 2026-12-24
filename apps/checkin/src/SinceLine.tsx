// The one line over the form that says what "Draft from my tasks" went by, with a press for the open tasks it did not list.
import type { ComponentChildren } from "preact";
import { LinkButton } from "@mini/kit";

const tasks = (n: number) => (n === 1 ? "task" : "tasks");

/** `open`: open tasks the check-in does not say. `added`: how many of them a press put in Up next, to take out again. */
export function SinceLine({ summary, open, added, onAdd, onTakeOut, children }: { summary: string; open: number; added: number; onAdd(): void; onTakeOut(): void; children?: ComponentChildren }) {
  return <p class="muted since-line" role="status">{summary}.{open > 0
    ? <> {open} more open {tasks(open)}. <LinkButton onClick={onAdd}>{open === 1 ? "Add it" : "Add them"}</LinkButton></>
    : added > 0 && <> {added} more {tasks(added)} added to Up next. <LinkButton onClick={onTakeOut}>{added === 1 ? "Take it out" : "Take them out"}</LinkButton></>}{children}</p>;
}
