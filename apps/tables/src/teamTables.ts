// Tables a team edits together, as they lie in its rooms: a list of them ("tables"), and a room for each that holds its rows, one
// entry to a row and in it one field to a column. So two people in different rows never meet, and two in one row only when it is
// the same cell. Rows and columns have a name of their own that never changes; where a row stands is a key in it. What comes out
// of a room was written by somebody else's Mini: it is checked here before anything reads it. Pure.
import type { Making } from "@mini/tables/file";
import { fileNameOf, MAX, newKey, text } from "./made";

export const LIST_ROOM = "tables";
export const roomOf = (id: string): string => `table-${id}`;

export interface TeamColumn { id: string; name: string }
/** A table in the list. `rows`: how many it had when it was shared; the table itself knows better. */
export interface TeamTable { name: string; columns: TeamColumn[]; by: { id: string; name: string }; at: number; rows: number }
/** A row: `o` is where it stands, and every other field is a column's id with what the cell says. A cell that says nothing has no field. */
export type TeamRow = Record<string, string> & { o: string };
export type Listed = TeamTable & { id: string };

/** A room holds 2,000 entries and 4 MB. A shared table starts below both, so that a team can go on in it. */
export const CAP = { shared: 1_500, rows: 1_900, columns: 50, bytes: 3_000_000, row: 28_000, cell: 8_000, /** Removed rows in one entry of the room that keeps them; it takes 64 KB. */ kept: 56_000 } as const;

const ID = /^[0-9a-z]{4,20}$/, ORDER = /^[0-9a-z]{1,200}$/;
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const size = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
const clean = (v: string, max: number): string => text(v, max * 4).replace(/\s+/g, " ").trim().slice(0, max);

export const tableKey = (id: string): string => `t:${id}`;
export const rowKey = (id: string): string => `r:${id}`;
export const idOf = (key: string): string => key.slice(2);

/** Why this is no entry of the list, or null when it is one. */
export function badTable(key: string, v: unknown): string | null {
  const t = record(v), by = record(t?.by);
  if (!key.startsWith("t:") || !ID.test(idOf(key))) return "an unknown entry";
  if (!t || typeof t.name !== "string" || !t.name.trim() || t.name.length > MAX.name) return "a table needs a name";
  if (!by || typeof by.id !== "string" || !by.id || by.id.length > 200 || typeof by.name !== "string" || by.name.length > 200) return "a table needs who shared it";
  if (typeof t.at !== "number" || !Number.isFinite(t.at) || typeof t.rows !== "number" || !Number.isSafeInteger(t.rows) || t.rows < 0) return "a table needs its time and rows";
  if (!Array.isArray(t.columns) || !t.columns.length || t.columns.length > CAP.columns) return "a table needs its columns";
  const seen = new Set<string>();
  for (const raw of t.columns) {
    const c = record(raw);
    if (!c || typeof c.id !== "string" || !/^c[0-9]{1,3}$/.test(c.id) || seen.has(c.id) || typeof c.name !== "string" || c.name.length > 200) return "a column needs a name of its own";
    seen.add(c.id);
  }
  return null;
}
/** Why this is no row, or null when it is one. */
export function badRow(key: string, v: unknown): string | null {
  const r = record(v);
  if (!key.startsWith("r:") || !ID.test(idOf(key))) return "an unknown entry";
  if (!r || typeof r.o !== "string" || !ORDER.test(r.o)) return "a row needs its place";
  for (const [k, cell] of Object.entries(r)) if (k !== "o" && (!/^c[0-9]{1,3}$/.test(k) || typeof cell !== "string" || cell.length > CAP.cell)) return "a cell holds words";
  return null;
}

// ---------------------------------------------------------------- tables somebody took off
/** The room beside the list that keeps the tables their team took off (@mini/past). What is in one stays in its own room until then. */
export const TAKEN_ROOM = `${LIST_ROOM}-past`;
/** What the list of them says of one. */
export const takenWords = (t: TeamTable): { title: string; line?: string } => ({ title: t.name, ...(t.by.name.trim() ? { line: `Shared by ${t.by.name.trim()}` } : {}) });

// ---------------------------------------------------------------- rows somebody removed
/** The room beside a table's own that keeps the rows its team removed (@mini/past). */
export const pastOf = (id: string): string => `${roomOf(id)}-past`;
/** Why this is not what one person removed at once, or null when it is. */
export function badRemoved(_key: string, v: unknown): string | null {
  if (!Array.isArray(v) || !v.length || v.length > CAP.rows) return "removed rows";
  for (const p of v) { const r = record(p); if (!r || typeof r.id !== "string" || badRow(rowKey(r.id), r.row)) return "a removed row"; }
  return null;
}
/** Removed rows in as few entries as they fit in. A row that says nothing is no loss, and is left out. */
export function toKeep(rows: readonly Placed[]): Placed[][] {
  const out: Placed[][] = [];
  let bytes = 0;
  for (const p of rows) {
    if (Object.keys(p.row).length < 2) continue;
    const more = size(p) + 1, last = out.at(-1);
    if (last && bytes + more <= CAP.kept) { last.push(p); bytes += more; } else { out.push([p]); bytes = more; }
  }
  return out;
}
/** What the list of removed rows calls them: what the first one says, and how many went with it. */
export function removedWords(rows: readonly Placed[], columns: readonly TeamColumn[]): { title: string; line?: string } {
  const row = rows[0]?.row, words = columns.map((c) => row?.[c.id]).filter(Boolean).join(", ").replace(/\s+/g, " "), more = rows.length - 1;
  return { title: words.length > 80 ? `${words.slice(0, 80).trimEnd()}…` : words || "A row", ...(more ? { line: `with ${more.toLocaleString("en-US")} more ${more === 1 ? "row" : "rows"}` } : {}) };
}

// ---------------------------------------------------------------- where a row stands
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
/** A key that sorts after `a` and before `b`. "" stands for the start and the end. Two people may find the same one: their rows then stand side by side. */
export function between(a: string, b: string): string {
  let out = "";
  for (let i = 0; ; i++) {
    const x = i < a.length ? DIGITS.indexOf(a[i] ?? "0") : 0, y = b && i < b.length ? DIGITS.indexOf(b[i] ?? "z") : 36;
    if (y - x > 1) return out + DIGITS[x + Math.floor((y - x) / 2)];
    out += DIGITS[x];
    // From here on anything stands before `b`.
    if (y > x) return out + between(a.slice(i + 1), "");
  }
}
/** `n` keys, in order and of one length, with room between any two, and half of all there are left for what comes after them. */
export function spread(n: number): string[] {
  const len = Math.max(2, Math.ceil(Math.log(n + 1) / Math.log(36)) + 1), step = Math.floor(36 ** len / 2 / (n + 1));
  return Array.from({ length: n }, (_, i) => ((i + 1) * step).toString(36).padStart(len, "0").replace(/0$/, "1"));
}
/** The key after `a`, the last one: a small step on, so that a table that only grows does not get longer keys. */
function after(a: string): string {
  const next = Number.parseInt(a.slice(0, 4).padEnd(4, "0"), 36) + 36;
  return next < 36 ** 4 ? next.toString(36).padStart(4, "0").replace(/0$/, "1") : between(a, "");
}
/** `n` keys between two rows, in order. */
export function betweenMany(a: string, b: string, n: number): string[] {
  if (!b) { const out: string[] = []; for (let i = 0; i < n; i++) out.push(after(out.at(-1) ?? a)); return out; }
  // What starts like a key between the two is between them as well.
  const one = between(a, b);
  return n === 1 ? [one] : spread(n).map((k) => one + k);
}
export interface Placed { id: string; row: TeamRow }
export const inOrder = (a: Placed, b: Placed): number => (a.row.o < b.row.o ? -1 : a.row.o > b.row.o ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Every row put in at one spot makes the keys there longer, and a room takes 200 characters (`ORDER`). Past `long` the rows around it are laid out anew, down to `short`. */
const LENGTH = { long: 150, short: 60 };
/**
 * Keys for `n` rows that come before the one at `i` (its length: at the end). Where the keys there have run out, because they became too
 * long or two people's rows got the same one, the nearest rows that will do are given new ones: `moved`, in an order in which no
 * row is out of its place at any moment, however few of them have got through.
 */
export function makeRoom(placed: readonly Placed[], i: number, n: number): { places: string[]; moved: Placed[] } {
  const o = (k: number): string => placed[k]?.row.o ?? "", a = o(i - 1), b = o(i), fits = (keys: readonly string[], most: number): boolean => keys.every((k) => k.length <= most);
  if (!b || a < b) { const places = betweenMany(a, b, n); if (fits(places, LENGTH.long)) return { places, moved: [] }; }
  for (let side = 2; ; side *= 2) {
    const from = Math.max(0, i - side), to = Math.min(placed.length, i + side), all = !from && to === placed.length, low = from ? o(from - 1) : "", high = o(to);
    if (!all && high && low >= high) continue;
    const keys = all ? spread(to - from + n) : betweenMany(low, high, to - from + n);
    if (!all && !fits(keys, LENGTH.short)) continue;
    const old = placed.slice(from, to), places = keys.splice(i - from, n), now = old.map((p, k): Placed => ({ id: p.id, row: { ...p.row, o: keys[k] ?? "z" } })), up = (_: Placed, k: number): boolean => now[k].row.o > old[k].row.o;
    return { places, moved: [...now.filter(up).reverse(), ...now.filter((p, k) => !up(p, k) && p.row.o !== old[k].row.o)] };
  }
}

// ---------------------------------------------------------------- sharing one
/** A table's name as it goes to the team, on one line. "" when nothing is left of it. */
export const nameFor = (v: string): string => clean(v, MAX.name);
export interface Ready { id: string; table: TeamTable; rows: Placed[] }
/** What the dialog has to say no to, in words for the person; or the table as it goes into the rooms. Rows with nothing in them stay behind. */
export function toShare(from: Making & { name: string }, by: TeamTable["by"], now: number): { no: string } | Ready {
  const lines = from.rows.filter((r) => r.some((c) => c.trim())), count = lines.length;
  const n = (x: number) => x.toLocaleString("en-US");
  if (!count) return { no: "There is nothing in this table yet." };
  if (count > CAP.shared) return { no: `A team’s table can start with at most ${n(CAP.shared)} rows, and this one has ${n(count)}. Save the rows you need as a table of their own and share that.` };
  if (from.columns.length > CAP.columns) return { no: `A team’s table can have at most ${CAP.columns} columns, and this one has ${n(from.columns.length)}.` };
  const columns = from.columns.map((name, c) => ({ id: `c${c}`, name: clean(name, 200) })), keys = spread(count);
  let bytes = 0;
  const rows: Placed[] = [];
  for (const [i, line] of lines.entries()) {
    const row: TeamRow = { o: keys[i] ?? "z" };
    for (const [c, col] of columns.entries()) {
      const cell = line[c] ?? "";
      if (cell.length > CAP.cell) return { no: `A cell in row ${n(i + 1)} is too long for a team’s table. It can hold ${n(CAP.cell)} characters.` };
      const words = text(cell, CAP.cell);
      if (words) row[col.id] = words;
    }
    const had = size(row);
    if (had > CAP.row) return { no: `Row ${n(i + 1)} holds too much for a team’s table.` };
    bytes += had;
    rows.push({ id: newKey(), row });
  }
  if (bytes > CAP.bytes) return { no: "This table holds too much for a team’s table. Share a smaller part of it." };
  return { id: newKey(), table: { name: nameFor(from.name) || "Table", columns, by, at: now, rows: count }, rows };
}

/** The table's own order as a table of its own, to save or open. */
export const copyOf = (t: TeamTable, rows: readonly Placed[]): Making & { name: string } => ({ name: fileNameOf(t.name), columns: t.columns.map((c) => c.name), rows: rows.map(({ row }) => t.columns.map((c) => row[c.id] ?? "")) });

/** A row with another word in one cell. An empty cell has no field. */
export function withCell(row: TeamRow, col: string, words: string): TeamRow {
  const next = { ...row };
  if (words) next[col] = words; else delete next[col];
  return next;
}
export const rowFits = (row: TeamRow): boolean => size(row) <= CAP.row && Object.values(row).every((c) => c.length <= CAP.cell);
/** Who may take a table off: who shared it, and who runs the place. */
export const mayTakeOff = (t: Pick<TeamTable, "by">, self: string | undefined, role: string): boolean => (!!self && t.by.id === self) || role === "owner" || role === "admin" || role === "manager";
