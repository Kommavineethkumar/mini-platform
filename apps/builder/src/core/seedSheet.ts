// A table another app handed over whole (sdk/js/src/makeApp.ts `sheet`; docs/design/builder-from-sheet.md, "From another app") as the
// plan of an app with its rows, the same one a spreadsheet gets. No model takes part, and the rows go no further than keptRows.ts.
// Pure: no DOM, no Preact.
import type { SeedColumn, SeedSheet } from "@mini/sdk";
import { type ColumnKind, planTable, type SheetPlan } from "./fromSheet";
import { namesPeople } from "./ready/own";
import { sheetTable } from "./sheet";

/** Ways a note or a page draws a tick, which a spreadsheet does not use. */
const ON = /^(?:\[x\]|x|✓|✔️?|✅|☑️?)$/i, OFF = /^(?:\[ ?\]|✗|✘|✖️?|❌|☐|[-–—])$/, WORDS = /^(?:yes|no|y|n|true|false)$/i;
const TICK_ON = /^(?:\[x\]|✓|✔️?|✅|☑️?)$/i;

/** What stands in a cell with nothing to say. A column of numbers with one is still a column of numbers. */
const NOTHING = /^(?:[-–—]|n\/a)$/i;
/** The cells of a column of ticks as yes and no, or null when it is something else. An "x" beside real ticks is a cross. */
function ticks(cells: readonly string[]): string[] | null {
  const said = cells.filter(Boolean);
  if (!said.length || !said.every((c) => ON.test(c) || OFF.test(c) || WORDS.test(c)) || !said.some((c) => ON.test(c) || /^\[ ?\]$|☐/.test(c))) return null;
  const cross = said.some((c) => TICK_ON.test(c)) && said.some((c) => /^x$/i.test(c));
  return cells.map((c) => (!c || WORDS.test(c) ? c : ON.test(c) && !(cross && /^x$/i.test(c)) ? "Yes" : "No"));
}

const KIND: Readonly<Record<NonNullable<SeedColumn["type"]>, ColumnKind>> = { text: "text", number: "number", date: "date", yesno: "yesno", choice: "choice", link: "url", email: "email" };

export function planSeed(title: string, s: SeedSheet): SheetPlan {
  // A column with no name and nothing in it says nothing. One with something in it is "Column 3", as in a spreadsheet.
  const kept = s.columns.flatMap((c, i) => (c.name || s.rows.some((r) => r[i]?.trim()) ? [{ c, i }] : []));
  const columns = kept.map(({ c, i }) => {
    const cells = s.rows.map((r) => (r[i] ?? "").replace(/<br\s*\/?>/gi, "\n").trim());
    return { c, i, cells: c.known ? cells : ticks(cells) ?? cells.map((w) => (NOTHING.test(w) ? "" : w)) };
  });
  const names = columns.map(({ c, i }) => c.name || `Column ${i + 1}`);
  // Its rows are counted from 1, as the person counts them: the line with the names is no row of a table.
  const table = sheetTable({ rows: [names, ...s.rows.map((_, r) => columns.map((x) => x.cells[r] ?? ""))], at: [0, ...s.rows.map((_, r) => r + 1)] }, 0);
  const { words: _, ...plan } = planTable(table, title, s.name);
  return {
    ...plan,
    columns: plan.columns.map((p, i) => {
      const own = columns[i]?.c;
      if (!own?.known || !own.type || !p.kind) return p;
      // The app it came from keeps this kind itself. Only long words are still told from short ones.
      const kind = own.type === "text" && p.found.type === "long" ? "long" : KIND[own.type];
      // A choice that holds people's names stays text: the words of a choice become part of the app.
      if (kind === "choice" && namesPeople(p.label)) return { ...p, kind: "text" as const };
      return { ...p, kind, ...(kind === "choice" && own.choices ? { words: own.choices } : {}) };
    }),
    ...(s.count > s.rows.length || s.part ? { of: s.part ? true as const : s.count } : {}), ...(s.wide ? { wide: true as const } : {}),
  };
}
