// A list of fields as a person edits it (ui/FieldRows.tsx): the Fields panel of an app (core/fieldsEdit.ts), "Start with your own
// list", and any other place that asks what should be kept. Only the rows and what can be done to them; what an app does with them
// is elsewhere. Pure: no DOM, no Preact.
import type { FieldType } from "./app/records";
import { kindOf, kindWords } from "./app/recordKinds";
import { kindFromName } from "./kindFromName";
import { readNumber, settleWork, takes, takesNumber, takesToday, type Work, WORK_OPS, type WorkOp } from "./app/worked";

/** One word a choice can be. The id stays while the word is typed over, so a new word is known from a renamed one. */
export interface FieldWord { id: string; word: string }

/** The kinds of a row: those of a field, one that is worked out from others, and the number that Mini gives each record. */
export type RowKind = FieldType | "files" | "worked" | "numbered";
/** One side of a worked-out field as it is picked. A field goes by the id of its row, so a new name of it changes nothing. */
export type RowSide = { field: string } | { typed: string } | { today: true } | null;
export interface RowWork { a: RowSide; op: WorkOp; b: RowSide }

export interface FieldRow {
  id: string;
  /** Its name, as the person reads it. */
  label: string;
  type: RowKind;
  /** `worked`: what it is worked out from. */
  work?: RowWork;
  options?: readonly FieldWord[];
  required?: boolean;
  unique?: boolean;
  /** The kinds it may be. Absent: any a person can pick. One or none: the kind is shown and cannot be changed. */
  kinds?: readonly RowKind[];
  /** `record`: what it looks for in other apps, as it was typed. Absent: what the field is called. */
  kind?: string;
  /** The kind in words, where it needs its own ("One of the projects"). */
  kindWords?: string;
  /** A choice whose words are not for changing. */
  fixed?: true;
  /** Why it cannot be taken away. Absent: it can. */
  stays?: string;
}

/** The kinds a person picks from, in the order of how often they are wanted. */
export const KINDS: readonly { type: RowKind; label: string }[] = [
  { type: "text", label: "Text" }, { type: "number", label: "Number" }, { type: "date", label: "Date" }, { type: "choice", label: "Choice" },
  { type: "yesno", label: "Yes or no" }, { type: "email", label: "Email" }, { type: "url", label: "Link" }, { type: "long", label: "Long text" },
  { type: "file", label: "Picture or file" }, { type: "files", label: "Pictures or files" },
];
export const WORKED_LABEL = "Worked out";
/** Kinds an app may have that are not offered here. */
const OTHER: Partial<Record<RowKind, string>> = { worked: WORKED_LABEL, numbered: "Given by Mini", datetime: "Date and time", list: "Several words", link: "From another list", record: "From another app" };
export const kindLabel = (type: RowKind): string => KINDS.find((k) => k.type === type)?.label ?? OTHER[type] ?? "Text";

/** `record`: what it looks for in other apps, "" when its words say nothing that could be a kind (core/app/recordKinds.ts). */
export const looksFor = (row: FieldRow): string => kindOf(row.kind?.trim() || row.label);
export const looksForWords = (row: FieldRow): string => { const kind = looksFor(row); return kind && `Finds ${kindWords(kind).many} in your other apps.`; };

/** What a kind may ask for. A choice and a yes or no always have an answer, and nobody is made to give a file. */
export const canRequire = (type: RowKind): boolean => type !== "worked" && type !== "numbered" && type !== "choice" && type !== "yesno" && type !== "file" && type !== "files";
export const canBeOnly = (type: RowKind): boolean => type === "text" || type === "number" || type === "date" || type === "email" || type === "url";

export const MAX_LABEL = 60;
export const MAX_WORD = 60;

let seq = 0;
const nextId = (): string => `new-${++seq}`;
export const newWord = (word = ""): FieldWord => ({ id: nextId(), word });
export const newRow = (label = "", type: RowKind = "text", options?: readonly string[]): FieldRow =>
  ({ id: nextId(), label, type, ...(type === "choice" ? { options: (options ?? ["", ""]).map((w) => newWord(w)) } : {}) });

/** A line added here, that no app has yet. */
export const isNewRow = (row: FieldRow): boolean => row.id.startsWith("new-") && !row.stays && !row.kinds;

/**
 * The row under another name. The kind of a new line goes with what its name says (kindFromName.ts), until the person picks one:
 * a kind that is not the one its last name says was picked.
 */
export function named(row: FieldRow, label: string): FieldRow {
  const kind = kindFromName(label);
  return isNewRow(row) && row.type === kindFromName(row.label) && kind !== row.type ? { ...withKind(row, kind), label } : { ...row, label };
}

/** The row with another kind: a new choice starts with two empty words, and what the new kind cannot ask for goes. */
export function withKind(row: FieldRow, type: RowKind): FieldRow {
  const { options, required, unique, work: _work, ...rest } = row;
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
  if (row.type === "choice" && !row.fixed) {
    const words = (row.options ?? []).map((o) => same(o.word)).filter(Boolean);
    if (new Set(words).size < words.length) return "Two of its words are the same.";
    if (words.length < 2) return "Give it at least two words to choose from.";
  }
  if (row.type === "record" && !looksFor(row)) return "Say what it finds in your other apps, like customer.";
  return row.type === "worked" ? workWrong(row, rows) : undefined;
}

/** The rows that say something: a line nobody filled in is not a field. */
export const usedRows = (rows: readonly FieldRow[]): FieldRow[] => rows.filter((r) => same(r.label) !== "" || r.stays || r.type !== "text");

// ---- fields that are worked out from others (core/app/worked.ts) ---------------------------------------

const worksOf = (w: RowWork | undefined): Work | null => {
  const side = (s: RowSide) => { if (!s || !("typed" in s)) return s; const number = readNumber(s.typed.trim()); return number === null ? null : { number }; };
  const a = side(w?.a ?? null), b = side(w?.b ?? null);
  return w && a && b ? { a, op: w.op, b } : null;
};
/** The rows as fields that go by the ids of their rows. One that is only half picked is left out. */
export const rowFields = (rows: readonly FieldRow[]) => rows.flatMap((r) => {
  const works = r.type === "worked" ? worksOf(r.work) : undefined;
  return works === null ? [] : [{ name: r.id, type: r.type === "worked" ? "number" as const : r.type, ...(works ? { works } : {}) }];
});
/** What a row holds or gives: "number", "text", "date"… Undefined while it cannot be worked out. */
export function givesOf(row: FieldRow, rows: readonly FieldRow[]): string | undefined {
  if (row.type !== "worked") return row.type;
  const got = settleWork(rowFields(rows)).get(row.id);
  return got && "type" in got ? got.type : undefined;
}
const labelOf = (id: string, rows: readonly FieldRow[]) => rows.find((r) => r.id === id)?.label.trim() || "a field without a name";
const idIn = (s: RowSide | undefined) => (s && "field" in s ? s.field : undefined);

function workWrong(row: FieldRow, rows: readonly FieldRow[]): string | undefined {
  const w = row.work, sides = [w?.a, w?.b];
  if (!w || sides.some((s) => !s)) return "Choose what it is worked out from.";
  if (sides.some((s) => s && "typed" in s && readNumber(s.typed.trim()) === null)) return "Type a number, like 12 or 0.2.";
  if (sides.some((s) => { const id = idIn(s); return id !== undefined && !rows.some((r) => r.id === id); })) return "A field it is worked out from is hidden or gone. Choose another.";
  const got = settleWork(rowFields(rows)).get(row.id);
  if (!got || "type" in got) return undefined;
  const by = labelOf(got.at ?? "", rows);
  if (got.wrong === "circle") return got.at === row.id ? "It cannot be worked out from itself. Choose another field." : `This and “${by}” are worked out from each other, so neither has an answer. Choose another field in one of them.`;
  if (got.wrong === "sides") return "Choose a field on one side at least.";
  const other = rows.find((r) => r.id === got.at);
  if (other?.type === "worked" && givesOf(other, rows) === undefined) return `“${by}” cannot be worked out yet, so this cannot either.`;
  // The same field on both sides of "days after" is wrong on one of them only: the one that wants a date is said.
  const at = idIn(w.a) === got.at && idIn(w.b) !== got.at ? "a" : "b";
  return `“${by}” does not hold ${w.op === "joined with" ? "words" : takesToday(w.op, at) ? "a date" : "a number"}. Choose another field.`;
}

/** The words that can stand after a first side: what is there decides. */
export function opsFor(side: RowSide, rows: readonly FieldRow[]): readonly WorkOp[] {
  if (side && "typed" in side) return WORK_OPS.filter((o) => takesNumber(o, "a"));
  if (side && "today" in side) return WORK_OPS.filter((o) => takesToday(o, "a"));
  const row = rows.find((r) => r.id === idIn(side)), gives = row && givesOf(row, rows);
  return gives ? WORK_OPS.filter((o) => takes(o, "a").includes(gives)) : WORK_OPS;
}
/** The rows a side can be: the first one of any word, the second one of the word that is picked. One that would go round in a circle is there too: what is wrong with it is said. */
export const sidesFor = (row: FieldRow, rows: readonly FieldRow[], op?: WorkOp): readonly FieldRow[] =>
  rows.filter((r) => {
    if (r.id === row.id || !r.label.trim()) return false;
    const gives = givesOf(r, rows) ?? "number";
    return op ? takes(op, "b").includes(gives) : WORK_OPS.some((o) => takes(o, "a").includes(gives));
  });

/** The row with another side or word: what no longer goes with it is let go. */
export function withWork(row: FieldRow, rows: readonly FieldRow[], to: Partial<RowWork>): FieldRow {
  const w: RowWork = { ...(row.work ?? { a: null, op: "plus", b: null }), ...to };
  const ops = opsFor(w.a, rows), op = ops.includes(w.op) ? w.op : ops[0] ?? "plus";
  const b = w.b, id = idIn(b);
  const fits = !b || ("typed" in b ? takesNumber(op, "b") : "today" in b ? takesToday(op, "b") : id === undefined || !rows.some((r) => r.id === id) || sidesFor(row, rows, op).some((r) => r.id === id));
  return { ...row, type: "worked", work: { a: w.a, op, b: fits ? b : null } };
}

/** A first guess for a new one, from what is there: two numbers, else a date, else two texts. */
export function guessWork(row: FieldRow, rows: readonly FieldRow[]): FieldRow {
  const are = (...types: string[]) => rows.filter((r) => r.id !== row.id && r.label.trim() && types.includes(r.type)).map((r) => ({ field: r.id }));
  const numbers = are("number"), dates = are("date", "datetime"), words = are("text");
  const first = numbers[0] ? { a: numbers[0], op: "times" as const, b: numbers[1] ?? null }
    : dates[0] ? { a: { today: true } as const, op: "days until" as const, b: dates[0] }
      : words.length > 1 ? { a: words[0] ?? null, op: "joined with" as const, b: words[1] ?? null } : { a: null, op: "plus" as const, b: null };
  return { ...withKind(row, "worked"), work: first };
}

/** "Price times Amount". */
export function workWords(w: RowWork | undefined, rows: readonly FieldRow[]): string {
  const side = (s: RowSide | undefined) => (!s ? "…" : "typed" in s ? s.typed.trim() || "…" : "today" in s ? "today" : labelOf(s.field, rows));
  const said = `${side(w?.a)} ${w?.op ?? "plus"} ${side(w?.b)}`;
  return said.charAt(0).toUpperCase() + said.slice(1);
}
/** The first field that is worked out from this one: then it has to stay. */
export const usedBy = (row: FieldRow, rows: readonly FieldRow[]): FieldRow | undefined =>
  rows.find((r) => r !== row && r.type === "worked" && (idIn(r.work?.a) === row.id || idIn(r.work?.b) === row.id));
