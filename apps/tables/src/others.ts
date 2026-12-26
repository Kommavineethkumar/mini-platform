// The other table, for adding its columns or comparing with it: one that is open here (as it reads now, with what was typed), another
// sheet of the same workbook, a file of the workspace or one of this computer. It is only read: it does not become an open file, and
// nothing is ever written to it.
import type { FileSheet } from "@mini/tables";
import { dayFirst, type Place } from "./api";
import type { OpenFile } from "./desk";
import { MAX_BYTES, readAll, TooBig } from "./disk";
import { openTable, sharedColumns, type Steps, suggestPairs } from "./parts";
import { basename, requireTable, wrongKind } from "./policy";
import { openFailure } from "./words";

export type Choice = { is: "sheet"; index: number } | { is: "open"; file: OpenFile } | { is: "file"; path: string; /** Changes to it that are kept here and not saved. */ unsaved?: number } | { is: "computer"; file: File };

export interface Other {
  name: string;
  sheets: { index: number; name: string }[];
  sheet(index: number): Promise<FileSheet>;
  /** The sheet the person chose; left out, the one that fits best is found. */
  start?: number;
  /** Another sheet of the workbook in front. */
  own?: boolean;
  mtime: number;
  /** Changes that are kept here and are not in the file that was read. */
  unsaved?: number;
}

const ofOpen = (f: OpenFile, without = -1): Pick<Other, "name" | "sheets" | "sheet" | "mtime"> => ({
  name: f.name, mtime: f.stamp.mtime, sheets: (f.table?.sheets ?? []).flatMap((s, index) => (index === without ? [] : [{ index, name: s.name || `Sheet ${index + 1}` }])),
  sheet: async (i) => { const seen = f.sheets.get(i)?.shown; if (seen) return seen; if (!f.table) throw new Error("This table was closed."); return f.table.sheet(i); },
});

/** Reads what was chosen. Throws an Error in words for the person. */
export async function openOther(place: Place, front: OpenFile, choice: Choice, o: Required<Steps>): Promise<Other> {
  if (choice.is === "sheet") return { ...ofOpen(front, front.sheet), start: choice.index, own: true };
  if (choice.is === "open") return { ...ofOpen(choice.file), ...((choice.file.table?.sheets.length ?? 0) > 1 ? {} : { start: 0 }) };
  const name = choice.is === "file" ? basename(choice.path) : choice.file.name, wrong = wrongKind(name);
  if (wrong) throw new Error(wrong);
  try {
    let bytes: Uint8Array, mtime: number;
    if (choice.is === "file") { const path = requireTable(choice.path); mtime = (await place.disk.stat(path)).mtime; bytes = await readAll(place.disk, path, { signal: o.signal, onProgress: (d) => o.onProgress(d * 0.5) }); }
    else { if (choice.file.size > MAX_BYTES) throw new TooBig(choice.file.size); mtime = choice.file.lastModified; bytes = new Uint8Array(await choice.file.arrayBuffer()); }
    const table = await openTable(bytes, name, { signal: o.signal, dayFirst: dayFirst(), onProgress: (d) => o.onProgress(0.5 + d * 0.5) });
    return { name, mtime, sheets: table.sheets.map((s, index) => ({ index, name: s.name || `Sheet ${index + 1}` })), sheet: (i) => table.sheet(i), ...(table.sheets.length > 1 ? {} : { start: 0 }), ...(choice.is === "file" && choice.unsaved ? { unsaved: choice.unsaved } : {}) };
  } catch (e) { if (o.signal.aborted) throw e; throw new Error(openFailure(name, e)); }
}

/** Sheets looked through for the one that fits. */
const MOST_SHEETS = 8;
/** The sheet of the other table to begin with: the chosen one, or the one with the most in common with `mine`. */
export async function bestSheet(mine: FileSheet, other: Other, score: (theirs: FileSheet) => Promise<number>, signal: AbortSignal): Promise<{ index: number; sheet: FileSheet }> {
  if (other.start !== undefined) return { index: other.start, sheet: await other.sheet(other.start) };
  let best: { index: number; sheet: FileSheet; at: number } | null = null, refused: unknown;
  for (const { index } of other.sheets.slice(0, MOST_SHEETS)) {
    let sheet: FileSheet;
    // One sheet without a table on it does not keep the others back.
    try { sheet = await other.sheet(index); } catch (e) { if (signal.aborted) throw e; refused ??= e; continue; }
    const at = sheet.rows && sheet.columns.length && mine.columns.length ? await score(sheet) : -1;
    if (!best || at > best.at) best = { index, sheet, at };
  }
  if (!best) throw refused instanceof Error ? refused : new Error(`${other.name} has no table in it.`);
  return best;
}
export const pairScore = (mine: FileSheet, file: string, signal: AbortSignal) => async (theirs: FileSheet): Promise<number> => (await suggestPairs(mine, theirs, { file, signal }))[0]?.score ?? 0;
export const likeScore = (mine: FileSheet, name: string) => async (theirs: FileSheet): Promise<number> => (2 * sharedColumns(mine, theirs).shared.length) / (mine.columns.length + theirs.columns.length) + (theirs.name && theirs.name === name ? 0.1 : 0);
