// Which reading tables have a row for which page or PDF, on this device (`readtable:notes`), so that the Browser and the Reader can
// offer one by name where words are selected (beside/serve.ts answers them). The note is what counts: this list is written again
// from it each time its table is on screen, and the worker looks in the note before it names one. For a PDF in a note other people
// read it also holds the row's own words, because the note has no path to know it by. Pure.
import { sourceKey } from "@mini/sdk/source";
import type { Home } from "../beside/model";
import type { ReadingTable } from "./model";

export const TABLES_KEY = "readtable:notes";
export const TABLES_LAB = "labsReadingTable";
const MOST = 60;

export interface TableRow { key: string; /** The row's first cell, where the note does not say the path. */ cell?: string }
export interface TableRecord {
  noteId: string; title: string; at: number; rows: TableRow[];
  /** Kept in a room, whose name is `team` when other people read it; `project`: the project the room belongs to. */
  room?: true; team?: string; project?: string;
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
export function tablesOf(raw: unknown): TableRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x): TableRecord[] => {
    const r = (x ?? {}) as Record<string, unknown>, noteId = str(r.noteId, 200);
    if (!noteId || !Array.isArray(r.rows)) return [];
    const rows = r.rows.slice(0, 200).flatMap((y): TableRow[] => { const o = (y ?? {}) as Record<string, unknown>, key = str(o.key, 2100), cell = str(o.cell, 1000); return key ? [{ key, ...(cell ? { cell } : {}) }] : []; });
    const team = str(r.team, 200), project = str(r.project, 200);
    return [{ noteId, title: str(r.title, 300), at: typeof r.at === "number" ? r.at : 0, rows, ...(r.room === true ? { room: true as const } : {}), ...(team ? { team } : {}), ...(project ? { project } : {}) }];
  });
}
export const inHome = (r: TableRecord, home: Home): boolean => !!r.room === home.room && (!home.room || r.project === home.project);
export const withTable = (all: readonly TableRecord[], r: TableRecord): TableRecord[] => [r, ...withoutTable(all, r.noteId)].slice(0, MOST);
export const withoutTable = (all: readonly TableRecord[], noteId: string): TableRecord[] => all.filter((x) => x.noteId !== noteId);
/** The table with a row for `key` that was used last. */
export const tableFor = (all: readonly TableRecord[], key: string): TableRecord | undefined => all.filter((r) => r.rows.some((x) => x.key === key)).sort((a, b) => b.at - a.at)[0];

/** The rows as the note has them now; `was` keeps what this device knows of the ones with no path in them. */
export function rowsNow(t: ReadingTable, was: readonly TableRow[]): TableRow[] {
  const named = was.filter((r) => r.cell && t.rows.some((x) => x.key === null && x.cell === r.cell));
  return [...t.rows.flatMap((r): TableRow[] => (r.source.place ? [{ key: sourceKey(r.source.place) }] : [])), ...named];
}
