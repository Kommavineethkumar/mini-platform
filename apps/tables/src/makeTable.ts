// A table Mini's Agent makes (`tables.make.v1`): one new CSV file of the workspace, written by the worker in one go. The person allowed "new
// tables only" (25 December 2026), so nothing here opens, changes, adds to or removes a table that is there: a taken name gets a number.
// A row can name the file it was read from: that stands in the table's last column, File, and Tables opens it from there (sourceFile.ts).
// Pure but for the `RowsDisk` it is given.
import { plainCell } from "@mini/tables/csv";
import { basename, copyName, hostPath, isBlocked, joinPath, normalizePath } from "./policy";
import { FILE_COLUMN, sourceText } from "./sourceFile";

export interface RowIn { cells: string[]; file?: string; page?: number }
export interface MakeIn { name: string; folder?: string; columns: string[]; rows: unknown[] }
export interface RowsDisk {
  stat(path: string): Promise<{ exists: boolean; kind: string; size: number }>;
  /** Makes a file; a taken name fails with `conflict`. */
  create(path: string, text: string): Promise<void>;
}

export const MOST = { columns: 50, rows: 1000, cell: 4000 } as const;
const refuse = (code: "invalid_input" | "not_found" | "conflict", message: string) => Object.assign(new Error(message), { code });

/** One value on one line, as text: control characters and line breaks are spaces. */
const cellText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "").slice(0, MOST.cell).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
/** In quotes where it holds any mark that could part cells, so that the first line always tells which one does. */
const written = (v: string): string => { const s = plainCell(v); return /[",;|\t]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const line = (cells: readonly string[]): string => `${cells.map(written).join(",") || '""'}\r\n`;

/** The rows as they came in, checked against the columns, so that no value lands under the wrong name. */
function readRows(raw: unknown, columns: readonly string[]): RowIn[] {
  if (!Array.isArray(raw) || !raw.length) throw refuse("invalid_input", "Give the rows of the table. Nothing can be added to it later, so give all of them.");
  if (raw.length > MOST.rows) throw refuse("invalid_input", `A table made here holds at most ${MOST.rows} rows.`);
  return raw.map((r: unknown, i) => {
    const o = (Array.isArray(r) ? { cells: r } : r && typeof r === "object" ? r : {}) as { cells?: unknown; file?: unknown; page?: unknown };
    if (!Array.isArray(o.cells) || o.cells.length !== columns.length) throw refuse("invalid_input", `Row ${i + 1} has ${Array.isArray(o.cells) ? o.cells.length : 0} cells and the table has ${columns.length}: ${columns.join(", ")}. Leave a cell empty ("") where the file says nothing. No table was made.`);
    let file: string | undefined;
    if (typeof o.file === "string" && o.file.trim()) {
      try { file = normalizePath(o.file.trim()); } catch { throw refuse("invalid_input", `Row ${i + 1} names a file outside the workspace. No table was made.`); }
    }
    const page = typeof o.page === "number" && Number.isSafeInteger(o.page) && o.page > 0 ? o.page : undefined;
    return { cells: o.cells.map(cellText), ...(file ? { file, ...(page ? { page } : {}) } : {}) };
  });
}

/** Every file a row names has to be there: a source that does not open is worse than none. */
async function checkFiles(rows: readonly RowIn[], disk: RowsDisk): Promise<void> {
  const files = [...new Set(rows.flatMap((r) => r.file ?? []))], gone: string[] = [];
  for (let i = 0; i < files.length; i += 8) {
    const some = files.slice(i, i + 8), found = await Promise.all(some.map((f) => (isBlocked(f) ? undefined : disk.stat(f).catch(() => undefined))));
    for (const [k, f] of some.entries()) if (!found[k]?.exists || found[k]?.kind !== "file") gone.push(f);
  }
  if (gone.length) throw refuse("not_found", `There is no file ${gone.slice(0, 5).join(", ")}${gone.length > 5 ? ` and ${gone.length - 5} more` : ""} in the workspace. Use the paths as they were given. No table was made.`);
}
const lineOf = (r: RowIn, withFile: boolean) => line([...r.cells, ...(withFile ? [r.file ? sourceText(r.file, r.page) : ""] : [])]);

/** Excel reads letters with accents wrongly without this mark. */
const MARK = "\ufeff";

export async function makeTable(input: MakeIn | undefined, disk: RowsDisk): Promise<{ path: string; name: string; rows: number }> {
  const columns = (Array.isArray(input?.columns) ? input.columns : []).map(cellText);
  if (!columns.length || columns.length > MOST.columns) throw refuse("invalid_input", `Give 1 to ${MOST.columns} column names.`);
  if (columns.some((c) => !c)) throw refuse("invalid_input", "Every column needs a name.");
  const twice = columns.find((c, i) => columns.findIndex((d) => d.toLowerCase() === c.toLowerCase()) !== i);
  if (twice) throw refuse("invalid_input", `Two columns are called ${twice}. Give each its own name.`);
  const rows = readRows(input?.rows, columns), withFile = rows.some((r) => r.file);
  if (withFile && columns.some((c) => c.toLowerCase() === FILE_COLUMN.toLowerCase())) throw refuse("invalid_input", `Leave the ${FILE_COLUMN} column out: Tables adds it from each row's file.`);
  const folder = typeof input?.folder === "string" && input.folder.trim() ? normalizePath(input.folder.trim()) : "";
  if (isBlocked(folder)) throw refuse("invalid_input", "Choose another folder. Mini keeps this one for passwords and keys.");
  if (folder && !(await disk.stat(folder).then((s) => s.exists && s.kind === "dir", () => false))) throw refuse("not_found", `There is no folder ${folder}.`);
  await checkFiles(rows, disk);
  const name = copyName(String(input?.name ?? "").replace(/\.(csv|tsv|xlsx)$/i, ""), "table.csv"), stem = name.slice(0, -4);
  const text = MARK + [line([...columns, ...(withFile ? [FILE_COLUMN] : [])]), ...rows.map((r) => lineOf(r, withFile))].join("");
  for (let n = 1; n < 100; n++) {
    const path = joinPath(folder, n === 1 ? name : `${stem} ${n}.csv`);
    if ((await disk.stat(path)).exists) continue;
    try { await disk.create(path, text); } catch (e) { if ((e as { code?: unknown } | null)?.code === "conflict") continue; throw e; }
    return { path, name: basename(path), rows: rows.length };
  }
  throw refuse("conflict", `There are too many tables called ${stem} here. Choose another name.`);
}

type Cap = <T>(capability: string, op: string, args: Record<string, unknown>) => Promise<T>;
export const workerDisk = (cap: Cap): RowsDisk => ({
  async stat(path) {
    try { const s = await cap<{ exists?: boolean; kind?: string; size?: number }>("host.fs", "stat", { path: hostPath(path) }); return { exists: s.exists !== false, kind: String(s.kind ?? ""), size: Number(s.size ?? 0) }; }
    catch (e) { if ((e as { code?: unknown } | null)?.code !== "not_found") throw e; return { exists: false, kind: "", size: 0 }; }
  },
  async create(path, content) { await cap("host.fs", "create", { path: hostPath(path), content }); },
});
