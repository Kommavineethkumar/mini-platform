// What only a detailed card has (cardLook.ts): the start of the task's notes, a bar for its steps, and its fields by name.
import { Icon } from "@mini/kit";
import { notesStart } from "./cardLook";
import { isEmptyValue, valueWords, type FieldDef, type FieldType, type Person, type Task } from "./core";
import { CardField } from "./fields";
import { stepsIn } from "./StepsBadge";
import { countWords } from "./steps";
import "./cardLook.css";

/** Notes change rarely and a board draws its cards often: each task's are read once. */
const starts = new WeakMap<Task, string>();
export function NotesStart({ task }: { task: Task }) {
  let words = starts.get(task);
  if (words === undefined) { words = notesStart(task.notes ?? ""); starts.set(task, words); }
  return words ? <span class="t-notes">{words}</span> : null;
}

export function StepsBar({ task }: { task: Task }) {
  const c = stepsIn(task);
  if (!c) return null;
  return (
    <span class="t-steps" data-done={c.done === c.total ? "" : undefined}>
      <Icon name={c.done === c.total ? "check" : "list"} size={12} />
      <span class="t-steps-bar" aria-hidden="true"><i style={{ transform: `scaleX(${c.done / c.total})` }} /></span>
      <span class="num" aria-hidden="true">{c.done}/{c.total}</span><span class="sr-only">{countWords(c)} steps done</span>
    </span>
  );
}

/** Said under their name as they are; the others have a chip of their own, which also reads out the name. */
const PLAIN: readonly FieldType[] = ["text", "number", "person", "agent"];
/** Up to five fields that have a value, each under its name. */
export function FieldRows({ task, defs, people, today }: { task: Task; defs: readonly FieldDef[]; people: Person[]; today: string }) {
  const has = defs.filter((d) => d.type !== "longtext" && !isEmptyValue(task.fields?.[d.id])).slice(0, 5);
  if (!has.length) return null;
  return <span class="t-rows">{has.map((d) => <span class="t-row" key={d.id}><span class="t-row-n" aria-hidden={PLAIN.includes(d.type) ? undefined : "true"}>{d.name}</span><span class="t-row-v">{PLAIN.includes(d.type) ? valueWords(d, task.fields?.[d.id], people).join(", ") : <CardField def={d} value={task.fields?.[d.id]} people={people} today={today} />}</span></span>)}</span>;
}
