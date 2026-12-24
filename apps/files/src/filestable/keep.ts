// Make a table from these files (Labs): what is kept on this device for a folder, so that coming back keeps every correction and reads only
// files that are new or have changed. The words of a file are never kept, only the cells and the line each came from. Pure.
import type { Column, SetId } from "./columns";
import { NAMES } from "./columns";
import type { Fact, Reading } from "./find";
import type { Place } from "./paper";
import type { ColumnId, RowValues, Value } from "./table";

export const VERSION = 1;
/** A correction, or a yes to what was read. A yes holds for that value only: read anew and found different, the cell asks again. */
export interface Fix { v: string; by: "typed" | "checked" | "agent"; /** Where it stands, when it was taken from the file. */ at?: Place; line?: string }
export interface Mine { v: number; set?: SetId; columns?: Column[]; fixes: Record<string, Record<string, Fix>>; /** Files that stay out of the table. */ out: string[]; /** Notes the person said are fine. */ fine: string[]; /** Size and time of each file a correction belongs to, to know it again under a new name. */ marks: Record<string, string> }
/** What one file said. `named`: the columns a person named, looked for in it already; null when it has none. */
export interface Had { mark: string; state: "read" | "no-text" | "failed"; why?: string; reading?: Reading; named?: Record<string, Fact | null>; /** Pages of a long PDF that were not read. */ skipped?: number }

export const empty = (): Mine => ({ v: VERSION, fixes: {}, out: [], fine: [], marks: {} });
export const markOf = ({ size, mtime }: { size: number; mtime?: number | null }): string => `${size}.${mtime ?? 0}`;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const texts = (x: unknown, most: number): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string").slice(0, most) : []);
const isPlace = (x: unknown): x is Place => isObject(x) && ((typeof x.page === "number" && Array.isArray(x.box) && x.box.length === 4 && x.box.every((n) => typeof n === "number")) || ["line", "from", "to"].every((k) => typeof x[k] === "number"));
/** What was kept, as far as it can be used. */
export function readMine(raw: unknown): Mine {
  const out = empty();
  if (!isObject(raw) || raw.v !== VERSION) return out;
  if (raw.set === "invoices" || raw.set === "letters" || raw.set === "own") out.set = raw.set;
  if (Array.isArray(raw.columns)) out.columns = raw.columns.filter((c): c is Column => isObject(c) && typeof c.name === "string" && typeof c.id === "string" && (c.id in NAMES || c.id.startsWith("own:"))).slice(0, 20);
  if (isObject(raw.fixes)) for (const [path, cells] of Object.entries(raw.fixes)) {
    if (!isObject(cells)) continue;
    const good = Object.entries(cells).flatMap(([id, f]) => (isObject(f) && typeof f.v === "string" && (f.by === "typed" || f.by === "checked" || f.by === "agent") ? [[id, { v: f.v, by: f.by, ...(isPlace(f.at) ? { at: f.at } : {}), ...(typeof f.line === "string" ? { line: f.line } : {}) }] as const] : []));
    if (good.length) out.fixes[path] = Object.fromEntries(good);
  }
  out.out = texts(raw.out, 2000); out.fine = texts(raw.fine, 500);
  if (isObject(raw.marks)) out.marks = Object.fromEntries(Object.entries(raw.marks).filter((e): e is [string, string] => typeof e[1] === "string"));
  return out;
}
export function readHad(raw: unknown): Map<string, Had> {
  const out = new Map<string, Had>();
  if (!isObject(raw) || raw.v !== VERSION || !isObject(raw.files)) return out;
  for (const [path, h] of Object.entries(raw.files)) if (isObject(h) && typeof h.mark === "string" && (h.state === "no-text" || h.state === "failed" || (h.state === "read" && isObject(h.reading) && isObject(h.reading.facts) && Array.isArray(h.reading.pairs)))) out.set(path, h as unknown as Had);
  return out;
}

/** A file that has another name now keeps its corrections: the same size and time, and the old name is gone. */
export function follow(mine: Mine, here: readonly { path: string; mark: string }[], had: Map<string, Had>): Mine {
  const now = new Set(here.map((f) => f.path)), lost = new Map(Object.entries(mine.marks).filter(([path]) => !now.has(path)).map(([path, mark]) => [mark, path]));
  if (!lost.size) return mine;
  let next = mine;
  for (const { path, mark } of here) {
    const was = lost.get(mark);
    if (!was || mine.marks[path]) continue;
    const { [was]: cells, ...fixes } = next.fixes, { [was]: _, ...marks } = next.marks;
    next = { ...next, fixes: cells ? { ...fixes, [path]: cells } : fixes, marks: { ...marks, [path]: mark }, out: next.out.map((p) => (p === was ? path : p)) };
    const read = had.get(was);
    if (read) { had.delete(was); had.set(path, read); }
  }
  return next;
}

/** The row with what the person put right over what was read. */
export function withFixes(row: RowValues, fixes: Record<string, Fix> | undefined): RowValues {
  if (!fixes) return row;
  const out: Record<string, Value | undefined> = { ...row };
  for (const [id, fix] of Object.entries(fixes)) {
    const read = row[id as ColumnId], from = { ...(fix.at ?? read?.at ? { at: fix.at ?? read?.at } : {}), ...(fix.line ?? read?.line ? { line: fix.line ?? read?.line } : {}) };
    if (fix.by === "checked") { if ((read?.v ?? "") === fix.v) out[id] = { ...(read ?? { v: "" }), sure: true, by: "checked" }; }
    // What the Agent gave gives way to what the rules find later, and asks until it is checked.
    else if (fix.by === "agent") { if (!read?.v) out[id] = { v: fix.v, sure: false, by: "agent", ...from }; }
    else out[id] = { v: fix.v, sure: true, by: "typed", ...from, ...(read?.v && read.v !== fix.v && read.at ? { alts: [{ v: read.v, at: read.at, line: read.line ?? "" }] } : {}) };
  }
  return out as RowValues;
}
