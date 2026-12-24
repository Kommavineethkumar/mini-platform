// A reading table: one row for each page or PDF, one column for each question, in a note of its own (docs/design/sources.md, "A
// reading table"; Labs in Notes). An app that has the pages or PDFs hands over their places, and Notes asks for the columns, makes
// the note and keeps it. Words selected while reading go to a table through `readingNotes` (readingNote.ts).
//
//   if (await readingTablesOn(mini)) row(START_TABLE, () => startReadingTable(mini, sources));
//
// Only the places and their titles go along, on the person's press. A private tab has no place: the app leaves it out first.
import * as MINI from "@mini/types/appIds";
import { parseSource, sourceKey, type DocumentSource, type PageSource, type SourceRef } from "./source";

/** The row or button that starts one. */
export const START_TABLE = "Compare in a table";
/** The most rows one hand-off starts with. */
export const TABLE_ROWS = 40;
const FIND = "notes.beside.find.v1";

/** What a row can be of. */
export type TablePlace = PageSource | DocumentSource;
/** `pick`: the person has not chosen among them yet, so none is ticked. */
export interface TableStart { sources: TablePlace[]; pick: boolean }

/** A page or a PDF as a row's place: no words and no page number, which belong to a cell. */
export function tablePlace(raw: unknown): TablePlace | null {
  const s = parseSource(raw);
  if (s?.kind === "page") return { kind: "page", url: s.url, ...(s.title ? { title: s.title } : {}) };
  return s?.kind === "document" ? { kind: "document", path: s.path, ...(s.title ? { title: s.title } : {}) } : null;
}

/** The hand-off as Notes reads it, or null. Untrusted: each place through `parseSource`, once each, `TABLE_ROWS` at most. */
export function parseTableStart(raw: unknown): TableStart | null {
  const r = raw as { sources?: unknown; pick?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || !Array.isArray(r.sources)) return null;
  const by = new Map<string, TablePlace>();
  for (const x of r.sources.slice(0, 500)) {
    const p = tablePlace(x);
    if (p && !by.has(sourceKey(p)) && by.size < TABLE_ROWS) by.set(sourceKey(p), p);
  }
  return by.size ? { sources: [...by.values()], pick: r.pick === true } : null;
}

/** The little this needs of `mini`, so a test can stand in for the shell. */
export interface TableHost {
  call(action: string, input: unknown): Promise<unknown>;
  ui: { openView(o: { app: string; view: string; slot: "pane"; params: Record<string, unknown> }): void };
}

/** Whether Notes makes reading tables here: it is installed and on, and so is its switch in Labs. */
export async function readingTablesOn(host: Pick<TableHost, "call">): Promise<boolean> {
  try { return Array.isArray(((await host.call(FIND, {})) as { tables?: unknown } | null)?.tables); } catch { return false; }
}

/** Open Notes on a new table with these as its rows. False when none of them is a page or a PDF. */
export function startReadingTable(host: Pick<TableHost, "ui">, sources: readonly (SourceRef | null)[], pick = false, now = Date.now()): boolean {
  const start = parseTableStart({ sources, pick });
  if (!start) return false;
  host.ui.openView({ app: MINI.notes, view: "beside", slot: "pane", params: { table: { at: now, start } } });
  return true;
}
