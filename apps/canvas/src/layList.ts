// What the "Lay out a note or table" dialog (LayOut.tsx) lists: the person's notes (noteList.ts) and the tables of the workspace (tableList.ts)
// as one short list, the newest first, or those that have the words typed. When only one of the two apps can be asked, its rows are shown
// and a sentence says what is missing.
import { findNotes, ROWS } from "./noteList";
import { tableFinder } from "./tableList";

/** "book": an Excel file, which is only ever shown when it was searched for. */
export type LayKind = "note" | "table" | "book";
export interface LayRow {
  kind: LayKind;
  /** The note's id, or the file's path. */
  id: string;
  title: string;
  /** The first words under a note's title, or those around what was searched; for a file the folder it is in. */
  words: string;
  /** When it was last changed; 0 when that is not known. */
  at: number;
}
export type LayFound = { is: "found"; rows: LayRow[]; /** Others match too. */ more: boolean; /** What could not be asked. */ but?: string } | { is: "failed"; why: string };

export function layFinder(): (query: string) => Promise<LayFound> {
  const findTables = tableFinder();
  return async (query) => {
    const q = query.trim().toLowerCase(), [notes, tables] = await Promise.all([findNotes(query), findTables(query)]);
    if (notes.is === "failed" && tables.is === "failed") return { is: "failed", why: notes.why };
    const files = tables.is === "found" ? tables.rows : [], pages = notes.is === "found" ? notes.rows.map((n): LayRow => ({ kind: "note", ...n })) : [];
    const but = notes.is === "failed" ? notes.why : tables.is === "failed" ? tables.why : undefined, rest = { more: files.length + pages.length > ROWS || (notes.is === "found" && notes.more), ...(but ? { but } : {}) };
    if (!q) return { is: "found", rows: [...pages, ...files].sort((a, b) => b.at - a.at).slice(0, ROWS), ...rest };
    // Neither kind crowds the other out; what has the words in its name comes before what has them somewhere inside.
    const some = files.slice(0, Math.max(ROWS / 2, ROWS - pages.length)), rows = [...pages.slice(0, ROWS - some.length), ...some], hit = (r: LayRow) => Number(r.kind !== "note" || r.title.toLowerCase().includes(q));
    return { is: "found", rows: rows.map((r, i) => ({ r, i })).sort((a, b) => hit(b.r) - hit(a.r) || a.i - b.i).map((x) => x.r), ...rest };
  };
}
