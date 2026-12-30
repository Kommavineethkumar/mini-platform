// A table laid out on a board (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md, "A table laid out on a board"): a CSV file of
// the person's becomes one frame with the file's name, a sticky for each row, and a frame for each value of one column, such as Status.
// How it stands is layPlan.ts; from then on it is a pair like any other, so a sticky moved to another frame is a new Status in the file.
//
// - Two choices are the person's: the column with the words, and the column that makes the frames, or none. Both are filled in: the first
//   column of mostly different words, and one with a few short values that come back.
// - Of the other columns the first few with something in them stand under the words as "Owner: Ann". A column of long texts stays in the
//   file, or every row would be too long for a sticky, and so do the columns past those; none of them is ever written to.
// - What a row says is read by copyTable.ts, the same way the comparison reads it, so right after it nothing differs.
//
// Pure: no DOM, no host.
import { COLUMN_LIMITS, type CopyColumns } from "./copies";
import { firstRows, headingKey, lookOver, readTable, tableSide, tooLong, type TableLook } from "./copyTable";
import { line } from "./handoff";
import { LONG, tidy } from "./inStep";
import { LAY_LIMITS, type LayPlan, type PlanGroup } from "./layPlan";
import { MAX_TEXT } from "./model";
import { cutText } from "./textLayout";

/** The most columns that stand under a row's words, and the longest a value of one may be. */
export const PARTS = { columns: 4, value: 120 } as const;

export interface TableColumn {
  /** Which one it is, from the left. */
  at: number;
  /** Its heading, by which it is found again. */
  head: string;
  /** What stands in it, blank cells left out. */
  values: string[];
}
export interface TableSurvey { text: string; look: TableLook; /** Those with a heading of their own and something under it. */ columns: TableColumn[]; /** How many have something in them at all. */ filled: number }

/** A file as it is before anyone chose anything; null when it has no headings with something under them. */
export function surveyTable(text: string): TableSurvey | null {
  const look = lookOver(text);
  if (!look) return null;
  const seen = new Set<string>(), columns: TableColumn[] = [], wide = look.rows.reduce((n, r) => Math.max(n, r.length), look.heads.length);
  let filled = 0;
  for (let at = 0; at < wide; at++) {
    const head = look.heads[at] ?? "", key = headingKey(head), values = look.rows.map((r) => tidy(r[at] ?? "")).filter(Boolean);
    if (!values.length) { if (key) seen.add(key); continue; }
    filled++;
    // A column is known by its heading alone: one without, or the second of a name, could not be found again.
    if (key && head.length <= COLUMN_LIMITS.head && !seen.has(key)) columns.push({ at, head, values });
    if (key) seen.add(key);
  }
  return columns.length ? { text, look, columns, filled } : null;
}

// ------------------------------------------------------------------ what is filled in

/** Words, and not a number, a date, a code ("TASK-12"), an address or a yes and no. */
const DATE = /^\d{1,4}[-/. ]\s?(?:\d{1,2}|\p{L}{3,9}\.?)[-/. ,]*\d{0,4}(?:[T ][\d:.]+Z?)?$/u, CODE = /^\S*[\d@]\S*$|:\/\//, YES_NO = /^(?:yes|no|true|false|y|n|x)$/i;
const isWords = (v: string): boolean => /\p{L}/u.test(v) && !DATE.test(v) && !CODE.test(v);
const different = (values: readonly string[]): number => new Set(values).size;
/** Headings that say how rows are sorted, tried first; any other column will do when its values look like it. */
const SORTS = /^(?:status|state|stage|group|phase|section|category|column|list)$/i;

export interface TableChoice { words: number; /** Null: no frames. */ group: number | null }
export function firstChoice(s: TableSurvey): TableChoice {
  const rows = s.look.rows.length, full = (c: TableColumn) => c.values.length * 2 >= rows, says = (c: TableColumn) => c.values.filter(isWords).length * 2 > c.values.length, apart = (c: TableColumn) => different(c.values) * 2 > c.values.length;
  const good = s.columns.filter((c) => full(c) && says(c) && apart(c)), words = good.find((c) => !SORTS.test(c.head)) ?? good[0] ?? s.columns.find((c) => full(c) && apart(c)) ?? s.columns.find(says) ?? (s.columns[0] as TableColumn);
  const sorts = s.columns.filter((c) => {
    const n = different(c.values);
    // Most rows have one, it is short, and it comes back: on the whole at least three rows to two values, or once under such a heading.
    return c !== words && full(c) && n >= 2 && n <= 8 && c.values.length > n && c.values.every((v) => v.length <= 40) && (SORTS.test(c.head) || (c.values.length * 2 >= n * 3 && says(c) && !c.values.every((v) => YES_NO.test(v))));
  });
  return { words: words.at, group: (sorts.find((c) => SORTS.test(c.head)) ?? sorts[0])?.at ?? null };
}

/** A heading as a sticky writes it before the colon: from its first letter on, without a colon of its own. */
function partName(head: string): string {
  let name = "";
  for (const c of tidy(head.replaceAll(":", " ")).replace(/^[^\p{L}]+/u, "")) { if (name.length + c.length > COLUMN_LIMITS.name) break; name += c; }
  return name.trim();
}

/** The columns that stand under the words, each by the name a sticky writes. */
function partsOf(s: TableSurvey, choice: TableChoice): CopyColumns["parts"] {
  const parts: CopyColumns["parts"] = [], used = new Set<string>();
  for (const c of s.columns) {
    const name = partName(c.head);
    if (parts.length >= PARTS.columns || c.at === choice.words || c.at === choice.group || !name || used.has(name.toLowerCase()) || c.values.some((v) => v.length > PARTS.value)) continue;
    used.add(name.toLowerCase());
    parts.push({ name, head: c.head });
  }
  return parts;
}

// ------------------------------------------------------------------ what would come

export interface TablePlan extends LayPlan {
  /** Which columns are the board's from then on, for the record. */
  table: CopyColumns;
  /** Rows without words, rows too long for a sticky, and columns that are not on the board: they stay in the table. */
  blank: number; long: number; columns: number;
  /** The first rows of what is on the board, headings first, for the small picture of it. */
  cells: string[][];
}
export type TableTrouble = "rows" | "headings";

/** What would go on the board, or why this file cannot be kept in step with one: too many rows, or headings that cannot be told apart. */
export function planTable(s: TableSurvey, name: string, choice: TableChoice): TablePlan | { trouble: TableTrouble } {
  const headOf = (at: number | null) => s.columns.find((c) => c.at === at)?.head ?? null, words = headOf(choice.words), title = cutText(line(name) || "Table", MAX_TEXT);
  if (words === null) return { trouble: "headings" };
  const parts = partsOf(s, choice), t = readTable(s.text, { words, group: headOf(choice.group), parts }, [], null);
  // Read as it will be read from now on: were it to find other columns than the ones shown here, the two would differ from the start.
  const at = (head: string) => s.columns.find((c) => c.head === head)?.at;
  if (!t || t.delim !== s.look.delim || t.head !== s.look.head || t.words !== choice.words || t.group !== (headOf(choice.group) === null ? null : choice.group) || t.parts.some((c, i) => c !== at(parts[i]?.head ?? ""))) return { trouble: "headings" };
  if (tooLong(t)) return { trouble: "rows" };

  const side = tableSide(t, title), called = new Map(side.groups.map((g) => [g.key, g.title])), group = (key: string): PlanGroup => ({ key, title: cutText(called.get(key) ?? "", MAX_TEXT), lines: [], whole: true });
  const top = group(side.groups[0]?.key ?? ""), groups = new Map<string, PlanGroup>();
  let notes = 0, left = 0, long = 0;
  // Down the file, so that a table past the limit shows its first rows and not the whole of its first group.
  for (const l of side.lines) {
    if (l.words.length > LONG) { long++; continue; }
    const there = l.group === top.key ? top : groups.get(l.group), full = notes >= LAY_LIMITS.notes || (!there && groups.size >= LAY_LIMITS.frames);
    if (full) { left++; if (there) there.whole = false; continue; }
    const g = there ?? group(l.group);
    if (!there) groups.set(l.group, g);
    g.lines.push(l.words);
    notes++;
  }
  return {
    title, top, groups: [...groups.values()], notes, left, part: left > 0, table: t.columns,
    blank: s.look.rows.length - side.lines.length, long, columns: s.filled - 1 - (t.group === null ? 0 : 1) - parts.length, cells: firstRows(t, 3, 3),
  };
}
