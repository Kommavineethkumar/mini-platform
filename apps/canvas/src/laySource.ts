// What the "Lay out a note or table" dialog (LayOut.tsx) knows of the thing that was chosen, whichever kind it is: the choices it has, what
// would come with them, what stays where it is, and the part of the record that says which it was. A note is read by noteToBoard.ts, a
// table by tableToBoard.ts. Pure: no DOM, no host.
import { COPIES_LIMITS, type BoardCopy, type KeptKind } from "./copies";
import { TABLE_ROWS } from "./copyTable";
import type { OtherNow } from "./copyWay";
import type { LayPlan } from "./layPlan";
import { noteStays, tableStays } from "./layWords";
import { headingsOf, planNote, readForBoard } from "./noteToBoard";
import { firstChoice, planTable, surveyTable, type TableChoice } from "./tableToBoard";

/** One value for each choice, "" for none of them. */
export type Chosen = readonly string[];
export interface LayChoice { label: string; value: string; options: { value: string; label: string }[] }
export interface Laying {
  plan: LayPlan;
  choices: LayChoice[];
  /** What is not laid out, each in one sentence. */
  stays: string[];
  /** A table's first rows, headings first. */
  cells?: string[][];
  record: Pick<BoardCopy, "kind" | "ref" | "title" | "stamp" | "table">;
}
export interface LaySource {
  kind: KeptKind;
  title: string;
  start: Chosen;
  /** With `trouble`, a sentence about why it cannot be laid out like this; another choice may do. */
  plan(chosen: Chosen): Laying | { trouble: string; choices: LayChoice[] };
}

const ALL = "";
export function noteSource(note: OtherNow): LaySource {
  const read = readForBoard(note), heads = headingsOf(read), many = heads.length > 1;
  return {
    kind: "note", title: note.title, start: [ALL],
    plan([only = ALL]) {
      const plan = planNote(read, note.title, only === ALL ? null : only);
      return {
        plan, stays: noteStays(plan, many, only !== ALL),
        choices: many ? [{ label: "What to put on the board", value: only, options: [{ value: ALL, label: "All of it" }, ...heads.map((h) => ({ value: h.key, label: h.title }))] }] : [],
        record: { kind: "note", ref: note.ref, title: (note.title || plan.title).slice(0, COPIES_LIMITS.title), stamp: note.stamp },
      };
    },
  };
}

/** The two choices stand from two columns on; a table of one column has nothing to choose. */
export function tableSource(now: OtherNow): LaySource | { trouble: string; choices: LayChoice[] } {
  const survey = surveyTable(now.text);
  if (!survey) return { trouble: "This table has no headings with rows under them. Put a heading over each column in Tables, then try again.", choices: [] };
  const first = firstChoice(survey), name = (at: number | null) => (at === null ? "" : String(at)), { columns } = survey;
  return {
    kind: "table", title: now.title, start: [name(first.words), name(first.group)],
    plan([w = name(first.words), g = ""]) {
      const words = Number(w), choice: TableChoice = { words, group: g === "" || g === w ? null : Number(g) }, plan = planTable(survey, now.title, choice);
      const option = (c: { at: number; head: string }) => ({ value: name(c.at), label: c.head }), choices = columns.length < 2 ? [] : [
        { label: "Words from", value: w, options: columns.map(option) },
        { label: "Frames from", value: name(choice.group), options: [{ value: "", label: "No frames" }, ...columns.filter((c) => c.at !== words).map(option)] },
      ];
      if ("trouble" in plan) return { choices, trouble: plan.trouble === "rows" ? `This table has more than ${TABLE_ROWS.toLocaleString()} rows, which is too many to keep in step with a board.` : "Two rows of this table look like its headings, so its columns cannot be told apart. Change one of them in Tables, then try again." };
      return {
        plan, choices, cells: plan.cells, stays: tableStays(plan, columns.find((c) => c.at === words)?.head ?? ""),
        record: { kind: "table", ref: now.ref, title: now.title.slice(0, COPIES_LIMITS.title), stamp: now.stamp, table: plan.table },
      };
    },
  };
}
