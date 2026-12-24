// A list of fields as a person edits it (ui/FieldRows.tsx): the Fields panel of an app (core/fieldsEdit.ts), "Start with your own
// list", and any other place that asks what should be kept. Only the rows and what can be done to them; what an app does with them
// is elsewhere. Pure: no DOM, no Preact.
import type { FieldType } from "./app/records";

/** One word a choice can be. The id stays while the word is typed over, so a new word is known from a renamed one. */
export interface FieldWord { id: string; word: string }

export interface FieldRow {
  id: string;
  /** Its name, as the person reads it. */
  label: string;
  type: FieldType;
  options?: readonly FieldWord[];
  required?: boolean;
  unique?: boolean;
  /** The kinds it may be. Absent: any a person can pick. One or none: the kind is shown and cannot be changed. */
  kinds?: readonly FieldType[];
  /** The kind in words, where it needs its own ("One of the projects"). */
  kindWords?: string;
  /** Why it cannot be taken away. Absent: it can. */
  stays?: string;
}

/** The kinds a person picks from, in the order of how often they are wanted. */
export const KINDS: readonly { type: FieldType; label: string }[] = [
  { type: "text", label: "Text" }, { type: "number", label: "Number" }, { type: "date", label: "Date" }, { type: "choice", label: "Choice" },
  { type: "yesno", label: "Yes or no" }, { type: "email", label: "Email" }, { type: "url", label: "Link" }, { type: "long", label: "Long text" },
  { type: "file", label: "Picture or file" },
];
/** Kinds an app may have that are not offered here. */
const OTHER: Partial<Record<FieldType, string>> = { datetime: "Date and time", list: "Several words", link: "From another list" };
export const kindLabel = (type: FieldType): string => KINDS.find((k) => k.type === type)?.label ?? OTHER[type] ?? "Text";

/** What a kind may ask for. A choice and a yes or no always have an answer, and nobody is made to give a file. */
export const canRequire = (type: FieldType): boolean => type !== "choice" && type !== "yesno" && type !== "file";
export const canBeOnly = (type: FieldType): boolean => type === "text" || type === "number" || type === "date" || type === "email" || type === "url";

export const MAX_LABEL = 60;
export const MAX_WORD = 60;

let seq = 0;
const nextId = (): string => `new-${++seq}`;
export const newWord = (word = ""): FieldWord => ({ id: nextId(), word });
export const newRow = (label = "", type: FieldType = "text", options?: readonly string[]): FieldRow =>
  ({ id: nextId(), label, type, ...(type === "choice" ? { options: (options ?? ["", ""]).map((w) => newWord(w)) } : {}) });

/** The row with another kind: a new choice starts with two empty words, and what the new kind cannot ask for goes. */
export function withKind(row: FieldRow, type: FieldType): FieldRow {
  const { options, required, unique, ...rest } = row;
  return {
    ...rest, type,
    ...(type === "choice" ? { options: options?.length ? options : [newWord(), newWord()] } : options?.length ? { options } : {}),
    ...(required && canRequire(type) ? { required } : {}), ...(unique && canBeOnly(type) ? { unique } : {}),
  };
}

/** `list` with the item at `from` at `to`; the same list when there is no such place. */
export function moved<T>(list: readonly T[], from: number, to: number): readonly T[] {
  const item = list[from];
  if (item === undefined || to < 0 || to >= list.length || from === to) return list;
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, item);
  return next;
}

const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** What is wrong with a row, in words for under it. `rows` are all of its list. An empty row says nothing until it is used. */
export function rowProblem(row: FieldRow, rows: readonly FieldRow[]): string | undefined {
  const name = same(row.label);
  if (!name) return row.stays || row.type !== "text" ? "Give it a name." : undefined;
  if (!/[\p{L}\p{N}]/u.test(name)) return "Use a letter or a number in the name.";
  if (rows.some((r) => r !== row && same(r.label) === name && rows.indexOf(r) < rows.indexOf(row))) return "There is a field with this name already.";
  if (row.type === "choice") {
    const words = (row.options ?? []).map((o) => same(o.word)).filter(Boolean);
    if (new Set(words).size < words.length) return "Two of its words are the same.";
    if (words.length < 2) return "Give it at least two words to choose from.";
  }
  return undefined;
}

/** The rows that say something: a line nobody filled in is not a field. */
export const usedRows = (rows: readonly FieldRow[]): FieldRow[] => rows.filter((r) => same(r.label) !== "" || r.stays || r.type !== "text");
