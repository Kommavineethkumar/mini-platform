// One line that makes a task, as it is typed (quickLine.ts): its words, what was read from them, and what was put back into
// the title. The newest words are in a ref too, so a press that comes before the last letter was drawn still counts.
import { useMemo, useRef, useState } from "preact/hooks";
import type { Column, FieldDef, FieldValues, Person, Task } from "./core";
import { fieldsPatch } from "./core";
import { fold } from "./listTasks";
import { boardLabels, keepKey, priorityField, readQuick, stillKept } from "./quickLine";
import type { LineContext, LinePart, QuickLine } from "./quickLine";

/** What a quick add box sends. Only what the line named is there. */
export interface QuickItem { title: string; fields: FieldValues; due?: string; person?: string; labels?: string[] }

/** What this board gives a line to read by. */
export const lineContext = (b: { tasks: readonly Task[]; defs: readonly FieldDef[]; people: readonly Person[]; meId: string; today: string }): LineContext =>
  ({ today: b.today, people: b.people, meId: b.meId, labels: boardLabels(b.tasks), priority: priorityField(b.defs) });

export interface Line {
  text: string;
  read: QuickLine;
  /** The newest words, and what they say. */
  now: () => { text: string; read: QuickLine };
  write: (text: string) => void;
  putBack: (part: LinePart) => void;
  /** A person was picked from the list for this name. */
  pickPerson: (name: string, id: string) => void;
  clear: () => void;
  context: LineContext;
  /** An input method is still composing a word. */
  composing: { current: boolean };
  isComposing: boolean; setComposing: (on: boolean) => void;
}

const NONE: ReadonlySet<string> = new Set();
export function useLine(context: LineContext, start = ""): Line {
  type State = { text: string; kept: ReadonlySet<string>; picked: ReadonlyMap<string, string> };
  const [state, paint] = useState<State>({ text: start, kept: NONE, picked: new Map() });
  const newest = useRef(state);
  const set = (next: State) => { newest.current = next; paint(next); };
  const composing = useRef(false);
  const [isComposing, paintComposing] = useState(false);
  const full = useMemo(() => ({ ...context, picked: state.picked }), [context, state.picked]);
  const read = useMemo(() => readQuick(state.text, full, state.kept), [state, full]);
  return {
    text: state.text, read, context: full, composing, isComposing,
    setComposing: (on) => { composing.current = on; paintComposing(on); },
    now: () => ({ text: newest.current.text, read: readQuick(newest.current.text, { ...context, picked: newest.current.picked }, newest.current.kept) }),
    write: (text) => set({ ...newest.current, text, kept: stillKept(text, newest.current.kept) }),
    putBack: (part) => set({ ...newest.current, kept: new Set([...newest.current.kept, keepKey(part)]) }),
    pickPerson: (name, id) => set({ ...newest.current, picked: new Map([...newest.current.picked, [fold(name), id]]) }),
    clear: () => set({ text: "", kept: NONE, picked: new Map() }),
  };
}

/** The task a line makes, with the field values filled in beside it. */
export function itemOf(read: QuickLine, values: FieldValues, context: LineContext): QuickItem {
  const one = (kind: LinePart["kind"]) => read.parts.find((p) => p.kind === kind)?.value;
  const due = one("due"), person = one("who"), priority = one("priority"), labels = read.parts.flatMap((p) => (p.kind === "label" ? [p.value] : []));
  return { title: read.title, fields: context.priority && priority ? { ...values, [context.priority.id]: priority } : values,
    ...(due ? { due } : {}), ...(person ? { person } : {}), ...(labels.length ? { labels } : {}) };
}
/** The field values a new task is sent with: only the fields this board shows. */
export const sentFields = (defs: FieldDef[], values: FieldValues): FieldValues | undefined => {
  const fields = fieldsPatch(defs, {}, values) as FieldValues;
  return Object.keys(fields).length ? fields : undefined;
};
export type AddColumn = Pick<Column, "id" | "name">;
