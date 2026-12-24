// Tables an agent or another app makes and adds to (`tables.create.v1`, `tables.rows.add.v1`): a CSV file of the workspace, written by the
// worker. It only ever makes a new file or adds lines at the end of one, so nothing that is there is changed, and nothing of what a
// file holds is answered. A row can name the file it was read from: that stands in the table's last column, File, and Tables opens it
// from there (sourceFile.ts). Pure but for the `RowsDisk` it is given.
import { plainCell } from "@mini/tables/file";
import { basename, copyName, hostPath, isBlocked, joinPath, normalizePath, requireTable } from "./policy";
import { FILE_COLUMN, sourceText } from "./sourceFile";

export interface RowIn { cells: string[]; file?: string; page?: number }
export interface CreateIn { name: string; folder?: string; columns: string[]; rows?: unknown[]; files?: boolean }
export interface RowsDisk {
  stat(path: string): Promise<{ exists: boolean; kind: string; size: number }>;
  read(path: string): Promise<string>;
  /** Makes a file; a taken name fails with `conflict`. */
  create(path: string, text: string): Promise<void>;
  append(path: string, text: string): Promise<void>;
  /** Puts `text` in place of the whole file. */
  replace(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export const MOST = { columns: 50, rows: 1000, cell: 4000, files: 300, bytes: 5 * 1024 * 1024 } as const;
const refuse = (code: "invalid_input" | "not_found" | "conflict", message: string) => Object.assign(new Error(message), { code });

/** One value on one line, as text: control characters and line breaks are spaces. */
const cellText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "").slice(0, MOST.cell).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
/** In quotes where it holds any mark that could part cells, so that the first line always tells which one does. */
const written = (v: string): string => { const s = plainCell(v); return /[",;|\t]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const line = (cells: readonly string[], mark: string, end: string): string => `${cells.map(written).join(mark) || '""'}${end}`;

/** The rows as they came in, checked against the columns, so that no value lands under the wrong name. */
function readRows(raw: unknown, columns: readonly string[]): RowIn[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw refuse("invalid_input", "rows must be a list.");
  if (raw.length > MOST.rows) throw refuse("invalid_input", `Give at most ${MOST.rows} rows at once, then add the rest with tables.rows.add.v1.`);
  return raw.map((r: unknown, i) => {
    const o = (Array.isArray(r) ? { cells: r } : r && typeof r === "object" ? r : {}) as { cells?: unknown; file?: unknown; page?: unknown };
    if (!Array.isArray(o.cells) || o.cells.length !== columns.length) throw refuse("invalid_input", `Row ${i + 1} has ${Array.isArray(o.cells) ? o.cells.length : 0} cells and the table has ${columns.length}: ${columns.join(", ")}. Leave a cell empty ("") where the file says nothing. No row was written.`);
    let file: string | undefined;
    if (typeof o.file === "string" && o.file.trim()) {
      try { file = normalizePath(o.file.trim()); } catch { throw refuse("invalid_input", `Row ${i + 1} names a file outside the workspace. No row was written.`); }
    }
    const page = typeof o.page === "number" && Number.isSafeInteger(o.page) && o.page > 0 ? o.page : undefined;
    return { cells: o.cells.map(cellText), ...(file ? { file, ...(page ? { page } : {}) } : {}) };
  });
}

/** Every file a row names has to be there: a source that does not open is worse than none. */
async function checkFiles(rows: readonly RowIn[], disk: RowsDisk): Promise<void> {
  const files = [...new Set(rows.flatMap((r) => r.file ?? []))], gone: string[] = [];
  if (files.length > MOST.files) throw refuse("invalid_input", `Give rows from at most ${MOST.files} files at once.`);
  for (let i = 0; i < files.length; i += 8) {
    const some = files.slice(i, i + 8), found = await Promise.all(some.map((f) => (isBlocked(f) ? undefined : disk.stat(f).catch(() => undefined))));
    for (const [k, f] of some.entries()) if (!found[k]?.exists || found[k]?.kind !== "file") gone.push(f);
  }
  if (gone.length) throw refuse("not_found", `There is no file ${gone.slice(0, 5).join(", ")}${gone.length > 5 ? ` and ${gone.length - 5} more` : ""} in the workspace. Use the paths as they were given. No row was written.`);
}
const lineOf = (r: RowIn, withFile: boolean, mark: string, end: string) => line([...r.cells, ...(withFile ? [r.file ? sourceText(r.file, r.page) : ""] : [])], mark, end);

/** Excel reads letters with accents wrongly without this mark, and a row added later may hold some. */
const MARK = "\ufeff";

export async function createTable(input: CreateIn | undefined, disk: RowsDisk): Promise<{ path: string; name: string; rows: number; text: string }> {
  const columns = (Array.isArray(input?.columns) ? input.columns : []).map(cellText);
  if (!columns.length || columns.length > MOST.columns) throw refuse("invalid_input", `Give 1 to ${MOST.columns} column names.`);
  if (columns.some((c) => !c)) throw refuse("invalid_input", "Every column needs a name.");
  const twice = columns.find((c, i) => columns.findIndex((d) => d.toLowerCase() === c.toLowerCase()) !== i);
  if (twice) throw refuse("invalid_input", `Two columns are called ${twice}. Give each its own name.`);
  const rows = readRows(input?.rows, columns), withFile = input?.files === true || rows.some((r) => r.file);
  if (withFile && columns.some((c) => c.toLowerCase() === FILE_COLUMN.toLowerCase())) throw refuse("invalid_input", `Leave the ${FILE_COLUMN} column out: Tables adds it from each row's file.`);
  const folder = typeof input?.folder === "string" && input.folder.trim() ? normalizePath(input.folder.trim()) : "";
  if (isBlocked(folder)) throw refuse("invalid_input", "Choose another folder. Mini keeps this one for passwords and keys.");
  if (folder && !(await disk.stat(folder).then((s) => s.exists && s.kind === "dir", () => false))) throw refuse("not_found", `There is no folder ${folder}.`);
  await checkFiles(rows, disk);
  const name = copyName(String(input?.name ?? "").replace(/\.(csv|tsv|xlsx)$/i, ""), "table.csv"), stem = name.slice(0, -4);
  const text = MARK + [line([...columns, ...(withFile ? [FILE_COLUMN] : [])], ",", "\r\n"), ...rows.map((r) => lineOf(r, withFile, ",", "\r\n"))].join("");
  for (let n = 1; n < 100; n++) {
    const path = joinPath(folder, n === 1 ? name : `${stem} ${n}.csv`);
    if ((await disk.stat(path)).exists) continue;
    try { await disk.create(path, text); } catch (e) { if ((e as { code?: unknown } | null)?.code === "conflict") continue; throw e; }
    return { path, name: basename(path), rows: rows.length, text };
  }
  throw refuse("conflict", `There are too many tables called ${stem} here. Choose another name.`);
}

/** The first line of a CSV, taken apart, and the mark between its cells. */
export function headOf(text: string): { columns: string[]; mark: string; end: string } {
  const from = text.startsWith(MARK) ? 1 : 0;
  const cut = (mark: string): { columns: string[]; stop: number } => {
    const columns: string[] = [];
    let cell = "", quoted = false, i = from;
    for (; i < text.length; i++) {
      const c = text[i] ?? "";
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
      else if (c === '"' && !cell) quoted = true;
      else if (c === mark) { columns.push(cell.trim()); cell = ""; }
      else if (c === "\n" || c === "\r") break;
      else cell += c;
    }
    return { columns: [...columns, cell.trim()], stop: i };
  };
  // A tie goes to the mark a person is least likely to write inside a name.
  const best = ["\t", ";", "|", ","].map((mark) => ({ mark, ...cut(mark) })).reduce((a, b) => (b.columns.length > a.columns.length || (a.columns.length === 1 && b.mark === ",") ? b : a));
  return { columns: best.columns, mark: best.mark, end: text[best.stop] === "\n" ? "\n" : "\r\n" };
}

export async function addRows(input: { path?: unknown; rows?: unknown } | undefined, disk: RowsDisk): Promise<{ path: string; name: string; rows: number; before: string; added: string }> {
  const path = requireTable(input?.path);
  if (!/\.(csv|tsv)$/i.test(path)) throw refuse("invalid_input", "Rows can be added to a CSV table. Save this one as CSV first.");
  const now = await disk.stat(path);
  if (!now.exists || now.kind !== "file") throw refuse("not_found", `There is no table ${path}.`);
  if (now.size > MOST.bytes) throw refuse("invalid_input", "This table is too large to add rows to here. Make a new one for the rest.");
  const before = await disk.read(path), { columns, mark, end } = headOf(before), withFile = columns.at(-1)?.toLowerCase() === FILE_COLUMN.toLowerCase();
  if (!before.trim()) throw refuse("invalid_input", "This table is empty. Make a new one with tables.create.v1.");
  const own = withFile ? columns.slice(0, -1) : columns, rows = readRows(input?.rows, own);
  if (!rows.length) throw refuse("invalid_input", "Give at least one row.");
  if (!withFile && rows.some((r) => r.file)) throw refuse("invalid_input", `This table has no ${FILE_COLUMN} column, so a row can't name its file.`);
  await checkFiles(rows, disk);
  const added = `${/[\r\n]$/.test(before) ? "" : end}${rows.map((r) => lineOf(r, withFile, mark, end)).join("")}`;
  // Added at the end in one write, so two helpers that add at the same moment lose nothing of each other.
  await disk.append(path, added);
  return { path, name: basename(path), rows: rows.length, before, added };
}

/** What a table made or added to here can be taken back by: it is left alone once anything else in it changed. */
export interface Change { v: 1; path: string; at: number; /** Letters of the file before; none for a new one. */ from: number | null; to: number; sum: string }
export function sumOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
export async function takeBack(change: Change, disk: RowsDisk): Promise<void> {
  const now = await disk.stat(change.path), name = basename(change.path), changed = () => refuse("conflict", `${name} changed since, so it was left as it is.`);
  if (!now.exists || now.kind !== "file") throw refuse("not_found", `${name} is no longer there.`);
  if (now.size > MOST.bytes * 2) throw changed();
  const text = await disk.read(change.path);
  if (text.length !== change.to || sumOf(text) !== change.sum) throw changed();
  if (change.from === null) await disk.remove(change.path); else await disk.replace(change.path, text.slice(0, change.from));
}

type Cap = <T>(capability: string, op: string, args: Record<string, unknown>) => Promise<T>;
export const workerDisk = (cap: Cap): RowsDisk => ({
  async stat(path) {
    try { const s = await cap<{ exists?: boolean; kind?: string; size?: number }>("host.fs", "stat", { path: hostPath(path) }); return { exists: s.exists !== false, kind: String(s.kind ?? ""), size: Number(s.size ?? 0) }; }
    catch (e) { if ((e as { code?: unknown } | null)?.code !== "not_found") throw e; return { exists: false, kind: "", size: 0 }; }
  },
  async read(path) {
    try { return (await cap<{ content: string }>("host.fs", "read", { path: hostPath(path) })).content; }
    catch (e) { if (/not valid UTF-8/i.test(String((e as { message?: unknown } | null)?.message))) throw refuse("invalid_input", "This table uses an older text format. Save it as CSV UTF-8 first."); throw e; }
  },
  async create(path, content) { await cap("host.fs", "create", { path: hostPath(path), content }); },
  async append(path, content) { await cap("host.fs", "write", { path: hostPath(path), content, append: true }); },
  async replace(path, content) { await cap("host.fs", "write", { path: hostPath(path), content }); },
  async remove(path) { await cap("host.fs", "remove", { path: hostPath(path) }); },
});
