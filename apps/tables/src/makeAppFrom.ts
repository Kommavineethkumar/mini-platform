// What "Make an app from this…" hands Mini's Builder of the table in front (Labs; sdk/js/src/makeApp.ts): its headings with what each
// column holds, its first few rows and how many there are. No more of the rows than those: Builder shows the person exactly what came
// before anything is made of it, and the promise that a model never sees rows is about Ask. Pure.
import type { AppSeedInput, SeedColumn } from "@mini/sdk";
import type { Column, Sheet } from "@mini/tables";

/** What Builder takes (SEED_LIMITS there; the test holds the two together). Columns past these are not worth looking through. */
export const TAKES = { columns: 24, rows: 5, choices: 8, choice: 40 } as const;

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/, LINK = /^(?:https?:\/\/|www\.)\S+$/i;
/** Cells looked at to tell addresses from other words. */
const LOOK = 200;
/** One cell with a note in it does not make a column of addresses something else. */
const NEARLY = 0.9;

function textColumn(sheet: Sheet, col: number): Omit<SeedColumn, "name"> {
  let seen = 0, emails = 0, links = 0, filled = 0;
  // As the rest of Tables does, two cells read the same whatever the case and the space around them: the first spelling stands for them.
  const values = new Map<string, { text: string; times: number }>();
  let few = true;
  for (let r = 0; r < sheet.rows && (few || seen < LOOK); r++) {
    const text = sheet.text(r, col).trim();
    if (!text) continue;
    if (seen < LOOK) { seen++; if (EMAIL.test(text)) emails++; else if (LINK.test(text)) links++; }
    if (!few) continue;
    filled++;
    const had = values.get(text.toLowerCase());
    if (had) had.times++; else values.set(text.toLowerCase(), { text, times: 1 });
    // A value too long to be sent whole is a sentence, not something to choose.
    few = values.size <= TAKES.choices && text.length <= TAKES.choice;
  }
  if (seen && emails >= seen * NEARLY) return { type: "email" };
  if (seen && links >= seen * NEARLY) return { type: "link" };
  // Eight names in nine rows are names. Values to choose from come up again: here, three cells for every two of them or more.
  if (few && values.size >= 2 && filled * 2 >= values.size * 3) return { type: "choice", choices: [...values.values()].sort((a, b) => b.times - a.times).map((v) => v.text) };
  return { type: "text" };
}
const columnOf = (sheet: Sheet, c: Column, i: number): SeedColumn => ({ name: c.name, ...(c.kind === "text" ? textColumn(sheet, i) : { type: c.kind }) });

export interface TableInFront {
  /** The file's name, and its workspace path: "" for a file of this computer, which nothing can open again. */
  name: string;
  path: string;
  /** Every sheet of the file as its tab names it, and which one is in front. */
  sheets: readonly string[];
  sheet: number;
  /** The sheet as it reads now, with changes that are not saved. */
  shown: Sheet;
  /** The rows on screen, in their order. */
  rows: readonly number[];
}

export function tableSeed(t: TableInFront): AppSeedInput {
  const { shown } = t, columns = shown.columns.slice(0, TAKES.columns), file = t.name.replace(/\.[a-z]+$/i, "") || t.name;
  // The whole table goes, not what a search or a condition left of it, so its first rows are then the file's own.
  const rows = t.rows.length === shown.rows ? t.rows.slice(0, TAKES.rows) : Array.from({ length: Math.min(shown.rows, TAKES.rows) }, (_, r) => r);
  return {
    kind: "table",
    title: t.sheets.length > 1 ? `${file}, ${t.sheets[t.sheet]}` : file,
    table: { columns: columns.map((c, i) => columnOf(shown, c, i)), rows: rows.map((r) => columns.map((_, c) => shown.text(r, c))), count: shown.rows },
    // Tables opens a file at the sheet it was left on, so the path is all it takes.
    ...(t.path ? { back: { view: "main", params: { path: t.path } } } : {}),
  };
}
