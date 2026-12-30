// Rows added at the end of a CSV table by a log the person set up (`tables.append.v1`), and the file such a log begins with
// (`tables.create.v1`). It runs in Mini's worker, with no view open, so nobody is there to look: it only ever adds, at the very end,
// and everything in the file stays as it was, byte for byte. A cell goes to the column of its name wherever that column stands now.
// While the person has changes to the file that are not saved, or another program has it open, nothing is written and the answer
// says so; the one who asked keeps the rows and comes again. Only the two ends of a file are read, so a long log costs no more than
// a short one. A worker can read text and no zip, so an Excel file cannot be logged to. Pure but for the `Disk` it is given.
import { openCsvOnly, plainCell } from "@mini/tables/csv";
import { type Disk, isNoFolder, NO_FOLDER, type Refusal, refusalOf, replaceFile, writeNew } from "./disk";
import { fileNameOf, text } from "./made";
import { basename, folderOf, isBlocked, joinPath } from "./policy";

/** How much of each end of a file is read. */
export const END = 64 * 1024;
/** A table without the log's columns is written once as a whole to get them; a longer one is left to the person. */
export const MOST_REMADE = 1024 * 1024;
export const MAX_ROWS = 500, MAX_COLUMNS = 20, MAX_CELL = 2000;
/** What a program keeps beside a file it has open (Excel, LibreOffice). Older than a day, it was left behind by one that crashed. */
const BESIDE = [(n: string) => `~$${n}`, (n: string) => `.~lock.${n}#`], LEFT_BEHIND_MS = 86_400_000;
/** Whether another program has the file open, by what it keeps beside it. */
export const openElsewhere = async (disk: Disk, path: string, now = Date.now()): Promise<boolean> => (await Promise.all(BESIDE.map((f) => disk.stat(joinPath(folderOf(path), f(basename(path))))))).some((b) => b.exists && now - b.mtime < LEFT_BEHIND_MS);

export type Why = Refusal | "unsaved" | "open" | "format" | "unnamed" | "columns" | "noFolder";
/** `wait`: nothing for the person to repair, the same call works later. Otherwise they have to choose or change something. */
export type Added = { added: number; /** Rows that were there already (`once`). */ had: number } | { added: 0; why: Why; words: string; wait: boolean };
export interface Rows { columns: readonly string[]; rows: readonly (readonly string[])[]; /** Leave out rows that are at the end of the file already: for a call that is made again because its answer got lost. */ once?: boolean }
/** Which column of the file each of the log's is, by name, and all names of the file, as they were the last time. */
export interface Known { as: Record<string, string>; names: string[] }

export const waits = (why: Why): boolean => ["unsaved", "open", "changed", "host", "full"].includes(why);
export function appendWords(why: Why, path: string, columns: readonly string[] = []): string {
  const name = basename(path);
  switch (why) {
    case "unsaved": return `${name} has changes in Tables that are not saved yet. New rows wait until you save them or take them back.`;
    case "open": return `${name} looks open in another program. New rows wait until you close it there.`;
    case "changed": return `${name} was being changed at that moment. Mini tries again.`;
    case "gone": return `${name} is not where it was. It may have been moved, renamed or deleted.`;
    case "link": return `${name} is a link to a file kept somewhere else, so Mini does not write to it.`;
    case "locked": return `${name} is marked as read only on this computer.`;
    case "taken": case "notAllowed": return "Tables may not change files in this workspace. You can allow it on Tables' page in the Library.";
    case "readOnly": return `This computer did not let Mini write to ${name}.`;
    case "full": return "The disk is full. New rows wait until there is room.";
    case "host": return `Tables could not reach ${name} just now. Mini tries again.`;
    case "noFolder": return `This workspace has no folder, so Mini can't reach ${name}.`;
    case "exists": return "There are many tables with this name already. Choose another name.";
    case "format": return `${name} is saved in an older text format that can't hold every letter. Save it as “CSV UTF-8”, or choose another table.`;
    case "unnamed": return `The columns of ${name} have no names, so Mini can't tell where a row goes. Name them first, or choose another table.`;
    case "columns": return `${name} has no column called ${columns.join(" or ")}. Add it in Tables, or choose another table.`;
    default: return `${name} could not be written to.`;
  }
}

/** The same name again when it is taken: "Rates 2.csv". */
const another = (name: string, n: number): string => (n < 2 ? name : name.replace(/\.csv$/, ` ${n}.csv`));
const enc = new TextEncoder();
/** A worker's decoder reads UTF-8 only and never complains, so the bytes are looked at first. A letter cut at either end is let off. */
export function isUtf8(b: Uint8Array): boolean {
  let i = 0;
  while (i < 3 && i < b.length && (b[i] & 0xc0) === 0x80) i++;
  while (i < b.length) {
    const c = b[i], more = c < 0x80 ? 0 : c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : -1;
    if (more < 0) return false;
    for (let k = 1; k <= more && i + k < b.length; k++) if ((b[i + k] & 0xc0) !== 0x80) return false;
    i += more + 1;
  }
  return true;
}
/** The bytes with a question mark for each that is no plain English: enough to find columns and line ends by. */
const plain = (b: Uint8Array): Uint8Array => b.map((c) => (c < 0x80 ? c : 0x3f));
const decode = (b: Uint8Array): string => new TextDecoder().decode(b);

/** The rows of the file's beginning, up to a line break that is not inside a quoted cell. Null when there is none. */
function wholeRows(b: Uint8Array): Uint8Array | null {
  let quoted = false, end = -1;
  for (let i = 0; i < b.length; i++) { if (b[i] === 0x22) quoted = !quoted; else if (!quoted && (b[i] === 10 || b[i] === 13)) end = i; }
  return end > 0 ? b.subarray(0, end) : null;
}
const withoutEnd = (b: Uint8Array): Uint8Array => { let n = b.length; while (n && (b[n - 1] === 10 || b[n - 1] === 13)) n--; return b.subarray(0, n); };
const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Where each of the log's columns is in the file: the one with its name, else the one it was the last time, else the one that stands
 * in its old place under a name the file did not have, which is a column the person called something else. -1: not there.
 */
export function placesOf(columns: readonly string[], names: readonly string[], known: Known | null): number[] {
  const at = (name: string): number => names.findIndex((n) => fold(n) === fold(name)), was = known ? new Set(known.names.map(fold)) : null;
  const found = columns.map((c) => { const now = at(c); return now >= 0 || !known?.as[c] ? now : at(known.as[c]); });
  return found.map((place, i) => {
    const old = place < 0 && known?.as[columns[i]] ? known.names.findIndex((n) => fold(n) === fold(known.as[columns[i]])) : -1;
    return old >= 0 && names[old] !== undefined && !was?.has(fold(names[old])) && !found.includes(old) ? old : place;
  });
}

const BY = ["", ",", ";", "\t", "|"];
/** What a line says in each cell, with this between them; "" for one cell. */
function cellsBy(line: string, by: string): string[] {
  const out: string[] = [];
  for (let i = 0; ;) {
    let cell = "";
    if (line[i] === '"') {
      const q = /^"((?:[^"]|"")*)"/.exec(line.slice(i));
      if (q) { cell = q[1].replaceAll('""', '"'); i += q[0].length; }
    }
    const end = by ? line.indexOf(by, i) : -1;
    out.push(cell + line.slice(i, end < 0 ? undefined : end));
    if (end < 0) return out;
    i = end + 1;
  }
}
/** The last rows of a file. Whether a cell stands in quotes there says nothing: how Tables writes one follows from the rest of the file, which may have changed since. */
class There {
  private readonly lines: Set<string>;
  private readonly said = new Set<string>();
  constructor(old: readonly string[], private readonly rows: readonly (readonly string[])[]) {
    this.lines = new Set(old);
    const wide = rows[0]?.length ?? 0;
    if (wide) for (const l of this.lines) for (const by of wide === 1 ? [""] : BY) { const cells = cellsBy(l, by); if (cells.length === wide) this.said.add(JSON.stringify(cells)); }
  }
  lacks = (line: string, i: number): boolean => !this.lines.has(line) && !(this.rows[i] && this.said.has(JSON.stringify(this.rows[i])));
}

/** Text of a page as a cell: one line, nothing hidden, and never something a spreadsheet would run. */
export const cellOf = (v: unknown): string => plainCell(text(v, MAX_CELL * 2).replace(/\s+/g, " ").trim().slice(0, MAX_CELL));

/** What was asked for, checked. Throws in words for the one who wrote the call. */
export function readRows(input: unknown): Rows {
  const i = (input ?? {}) as Record<string, unknown>, columns = namesOf(i.columns);
  if (!Array.isArray(i.rows) || i.rows.length > MAX_ROWS || i.rows.some((r) => !Array.isArray(r) || r.length > columns.length)) throw new Error(`"rows" must be up to ${MAX_ROWS} lists of cells, none longer than "columns"`);
  return { columns, rows: (i.rows as unknown[][]).map((r) => columns.map((_, c) => cellOf(r[c]))).filter((r) => r.some(Boolean)), once: i.once === true };
}
export function namesOf(v: unknown): string[] {
  const names = Array.isArray(v) ? v.map((c) => cellOf(c).slice(0, 200)) : [];
  if (!names.length || names.length > MAX_COLUMNS || names.some((n) => !n) || new Set(names.map(fold)).size !== names.length) throw new Error(`"columns" must be 1 to ${MAX_COLUMNS} different names`);
  return names;
}

export async function appendRows(disk: Disk, path: string, ask: Rows, o: { known?: Known | null; unsaved?: boolean; now?: number } = {}): Promise<{ answer: Added; known?: Known }> {
  const no = (why: Why, columns?: readonly string[]): { answer: Added } => ({ answer: { added: 0, why, words: appendWords(why, path, columns), wait: waits(why) } });
  try {
    const st = await disk.stat(path);
    if (!st.exists || (st.kind !== "file" && st.kind !== "symlink")) return no("gone");
    if (st.kind === "symlink") return no("link");
    if (st.readonly) return no("locked");
    if (o.unsaved) return no("unsaved");
    if (await openElsewhere(disk, path, o.now)) return no("open");
    if (!ask.rows.length) return { answer: { added: 0, had: 0 } };

    const { size } = st, first = (await disk.read(path, 0, END)).bytes, last = size <= END ? first : (await disk.read(path, size - END, END)).bytes;
    if (first.includes(0) || last.includes(0) || (first[0] === 0xff && first[1] === 0xfe) || (first[0] === 0xfe && first[1] === 0xff)) return no("format");
    const utf8 = isUtf8(first) && isUtf8(last), ends = last.length > 0 && (last[last.length - 1] === 10 || last[last.length - 1] === 13);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: every character that is not plain English
    if (!utf8 && ask.rows.some((r) => r.some((c) => /[^\x00-\x7f]/.test(c)))) return no("format");
    const mark = first[0] === 0xef && first[1] === 0xbb && first[2] === 0xbf ? 3 : 0, body = first.subarray(mark), cut = size <= END ? withoutEnd(body) : wholeRows(body);
    // Empty: somebody's save may be under way, which many programs begin by emptying the file. The rows then come with the next try.
    if (!first.length) return no(size || (await disk.stat(path)).size ? "changed" : "format");
    if (!cut?.length) return no("format");
    const head = utf8 ? cut : plain(cut), table = await openCsvOnly(head, false), sheet = await table.sheet(0);
    const names = sheet.columns.map((c) => c.name);
    // A file with no line of names has only the ones it is shown with.
    const given = decode(head).split(/[\r\n]/, 25).join("\n");
    if (names.every((n) => !given.includes(n))) return no("unnamed");
    const places = placesOf(ask.columns, names, o.known ?? null), missing = ask.columns.filter((_, i) => places[i] < 0);
    if (missing.length) return await remade(disk, path, ask, places, size, utf8, mark, no);

    // The rows are written as Tables itself would write them under the ones at the top: its separator, its quotes, its line breaks.
    const cells = ask.rows.flatMap((r, i) => r.flatMap((t, c) => (t ? [{ row: sheet.rows + i, col: places[c], text: t }] : [])));
    const saved = decode((await table.save([{ sheet: 0, cells }])).subarray(head.length)), by = /^(?:\r\n|\r|\n)/.exec(saved)?.[0] ?? "\n";
    // A file that is one line of names shows its own line break only after it.
    const eol = /[\r\n]/.test(decode(head)) ? by : /^(?:\r\n|\r|\n)/.exec(decode(body.subarray(cut.length, cut.length + 2)))?.[0] ?? by;
    const all = saved.slice(by.length).split(by), old = decode(utf8 ? last : plain(last)).split(/\r\n?|\n/).slice(size > END ? 1 : 0);
    const lines = ask.once ? all.filter(new There(old, all.length === ask.rows.length ? ask.rows.map((r) => names.map((_, c) => r[places.indexOf(c)] ?? "")) : []).lacks) : all;
    const known: Known = { as: Object.fromEntries(ask.columns.map((c, i) => [c, names[places[i]]])), names };
    // The file ends as it did: with a line break or without.
    if (lines.length) await disk.append(path, enc.encode(`${ends ? "" : eol}${lines.join(eol)}${ends ? eol : ""}`));
    return { answer: { added: lines.length, had: all.length - lines.length }, known };
  } catch (e) { return no(isNoFolder(e) ? "noFolder" : refusalOf(e)); }
}

/** The first rows of a log in a table that does not have its columns yet: they come at the right, and the rest stays as it is. */
async function remade(disk: Disk, path: string, ask: Rows, places: readonly number[], size: number, utf8: boolean, mark: number, no: (why: Why, columns?: readonly string[]) => { answer: Added }): Promise<{ answer: Added; known?: Known }> {
  const missing = ask.columns.filter((_, i) => places[i] < 0);
  if (!utf8) return no("format");
  if (size > MOST_REMADE) return no("columns", missing);
  const was = (await disk.read(path, 0, MOST_REMADE)).bytes;
  if (was.length !== size) return no("changed");
  if (!isUtf8(was)) return no("format");
  const table = await openCsvOnly(was.subarray(mark), false), sheet = await table.sheet(0), wide = sheet.columns.length;
  const cols = places.map((p, i) => (p < 0 ? wide + missing.indexOf(ask.columns[i]) : p));
  const columns = [...sheet.columns.map((c, col) => ({ col, name: c.name })), ...missing.map((name, i) => ({ col: wide + i, name }))];
  const cells = ask.rows.flatMap((r, i) => r.flatMap((t, c) => (t ? [{ row: sheet.rows + i, col: cols[c], text: t }] : [])));
  let made: Uint8Array;
  try { made = await table.save([{ sheet: 0, cells, columns }]); } catch { return no("columns", missing); }
  const next = new Uint8Array(mark + made.length);
  next.set(was.subarray(0, mark)); next.set(made, mark);
  const r = await replaceFile(disk, path, was, next);
  if (!r.ok) return no(r.why);
  const names = columns.map((c) => c.name);
  return { answer: { added: ask.rows.length, had: 0 }, known: { as: Object.fromEntries(ask.columns.map((c, i) => [c, names[cols[i]]])), names } };
}

/** A table with these columns, empty unless it is given rows, in the workspace folder. A name that is taken is never written over: the next free one is used. */
export async function createTable(disk: Disk, name: string, columns: readonly string[], rows: readonly (readonly string[])[] = []): Promise<{ path: string } | { path: ""; why: Why; words: string }> {
  const quoted = [columns, ...rows].map((r) => r.map((c) => (/[",;|\t\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(",")).join("\r\n"), called = fileNameOf(name), file = `${isBlocked(`${called}.csv`) ? "Table" : called}.csv`;
  // The mark in front lets Excel read letters with accents, which a page may bring any day.
  const bytes = enc.encode(`\ufeff${quoted}\r\n`);
  for (let n = 1; n <= 50; n++) {
    const path = another(file, n), r = await writeNew(disk, path, bytes);
    if (r.ok) return { path };
    if (isNoFolder(r.error)) return { path: "", why: "noFolder", words: NO_FOLDER };
    if (r.why !== "exists") return { path: "", why: r.why, words: appendWords(r.why, path) };
  }
  return { path: "", why: "exists", words: appendWords("exists", file) };
}
