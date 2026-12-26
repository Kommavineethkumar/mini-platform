// A table of a web page put into a file that follows it (docs/design/page-tables.md): what the page said the last time, what it says now
// and the file as it is now go in; the cells to change come out, or a reason to change nothing. What the person wrote, added, moved or
// took out is never undone, and a page that is not laid out as before never fills a column with something else. Pure.
import { type Num, readNumber, readWhen } from "@mini/tables/csv";
import type { FileSheet, SheetChanges } from "@mini/tables";
import { type Known, placesOf } from "./append";

/** The page's table as it is now. `part`: the page had more rows than were read, so a row that is not here may still be there. */
export interface PageRows { columns: string[]; /** The page named the columns. */ header: boolean; rows: string[][]; part?: boolean }
/** What is kept of the page between two updates. */
export interface Followed {
  v: 1;
  /** The columns that are followed: what the page calls them, and what the file does. */
  columns: { page: string; file: string }[];
  header: boolean;
  /** All columns the page's table had, also those that are not followed. */
  all: string[];
  /** The page's cells in these columns as they were, those of rows that are gone from it last (`gone` of them). */
  rows: string[][];
  gone: number;
  /** The columns, by place in `columns`, that say which row a row is. */
  key: number[];
  /** The file's columns the last time, to find one that got another name. */
  names: string[];
  /** Rows the person took out of the file, by their key. */
  out: string[];
  /** What the file calls the column that says what happened. "": the person took it out. Left out: it did not have one yet. */
  mark?: string;
  /** Short sums of the marks that Mini wrote and that are in the file: what the person wrote behind one makes it theirs. */
  wrote?: string[];
}
export interface Said {
  changed: number; added: number; gone: number; back: number;
  /** Cells the page changed and the person had written over. */
  kept: number;
  /** Rows that look the same as another by their key. */
  alike: number;
  /** Columns of the page that are not followed since they are new. */
  fresh: string[];
}
export type Pause = "columns" | "kind" | "money" | "numbers" | "rows" | "file" | "key";
export type Merged = { why: Pause; words: string } | { why?: undefined; changes: SheetChanges | null; next: Followed; said: Said };

export const MARK = "On the page";
const MARKED = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, OUT_MAX = 5000;
const sum = (s: string): string => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
const quoted = (names: readonly string[]): string => { const some = names.slice(0, 3).map((n) => `“${n.length > 40 ? `${n.slice(0, 39)}…` : n}”`); return names.length > 3 ? `${some.join(", ")} and ${names.length - 3} more` : some.length > 1 ? `${some.slice(0, -1).join(", ")} and ${some.at(-1)}` : some.join(""); };

/** Names that can be told apart: the second "Won" is "Won (2)". */
export function namesApart(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((n, i) => {
    const base = n.replace(/\s+/g, " ").trim() || `Column ${i + 1}`;
    let name = base;
    for (let k = 2; used.has(fold(name)); k++) name = `${base} (${k})`;
    used.add(fold(name));
    return name;
  });
}

// ------------------------------------------------------------------ cells

/** Writes 1.204,50 rather than 1,204.50. "": it cannot be told. */
type Point = "." | "," | "";
const pointOf = (s: string): Point => {
  const m = /^[^\d]*((?:\d{1,3}(?:[.,' \u00a0\u202f\u2019]\d{3})*|\d+))(?:([.,])(\d+))?[^\d]*$/.exec(s.trim());
  if (!m) return "";
  const group = /[.,]/.exec(m[1])?.[0], point = m[2];
  if (point && (group || m[3].length !== 3)) return group === point ? "" : (point as Point);
  return "";
};
const pointsOf = (cells: readonly string[]): Point => { let dot = 0, comma = 0; for (const c of cells) { const p = pointOf(c); if (p === ".") dot++; else if (p === ",") comma++; } return dot && !comma ? "." : comma && !dot ? "," : ""; };
const numberIn = (s: string, point: Point): Num | null => readNumber(s, point === ",");

/** What a cell says, whatever the way it is written: for telling whether the person changed it, and which row a row is. */
export function saidBy(cell: string, point: Point = ""): string {
  const s = cell.trim();
  if (!s) return "";
  const n = /\d/.test(s) ? numberIn(s, point) : null;
  if (n) return `#${n.n}${n.sign}`;
  const w = /\d/.test(s) ? readWhen(s) : null;
  // 03/04/2026 can be two days: then only the same writing is the same day.
  return w && w.day !== null && w.day === w.month ? `@${w.day}` : fold(s);
}
const sameCell = (a: string, b: string, pa: Point, pb: Point): boolean => {
  if (a === b || fold(a) === fold(b)) return true;
  const x = saidBy(a, pa), y = saidBy(b, pb);
  if (x === y) return true;
  // A spreadsheet program may write "$1,204.50" as 1204.5.
  const m = x.startsWith("#") ? numberIn(a, pa) : null, n = y.startsWith("#") ? numberIn(b, pb) : null;
  return !!m && !!n && m.n === n.n && (m.sign === "" || n.sign === "") && m.sign !== "%" && n.sign !== "%";
};
/** The page's cell the way the file writes that column by now: `mine` stands for what the page had written as `was`. */
function inStyle(now: string, was: string, mine: string, point: Point, own: Point): string {
  if (mine === was) return now;
  const n = numberIn(now, point), like = numberIn(mine, own);
  if (!n || !like) return now;
  const comma = own === ",", big = /\d([.,' \u00a0\u202f\u2019])\d{3}(?!\d)/.exec(mine)?.[1], group = big && big !== (comma ? "," : ".") ? big : "";
  const digits = Math.max(like.sign || group || like.decimals ? n.decimals : 0, /e/i.test(now) ? 0 : n.decimals), [whole, rest] = Math.abs(n.n).toFixed(Math.min(digits, 20)).split(".");
  const body = `${n.n < 0 ? "-" : ""}${group ? whole.replace(/\B(?=(\d{3})+$)/g, group) : whole}${rest ? `${comma ? "," : "."}${rest}` : ""}`;
  return like.form ? (like.before ? `${like.form}${body}` : `${body}${like.form}`) : body;
}

// ------------------------------------------------------------------ which row a row is

const column = (rows: readonly (readonly string[])[], c: number): string[] => rows.map((r) => r[c] ?? "");
const NAMING = /^(id|code|symbol|ticker|currency|isin|sku|ean|isbn|name|title|country|city|team|player|product|item|company|url|email|e-mail|year|date|day|month)$/i;
/** The columns that tell the rows apart. */
export function keyOf(columns: readonly string[], rows: readonly (readonly string[])[]): number[] {
  const said = columns.map((_, c) => column(rows, c).map((s) => saidBy(s)));
  const whole = (cols: readonly number[]): boolean => { const seen = new Set<string>(); for (let r = 0; r < rows.length; r++) { const k = cols.map((c) => said[c][r]).join("\u0001"); if (cols.every((c) => !said[c][r]) || seen.has(k)) return false; seen.add(k); } return true; };
  const filled = (c: number): boolean => said[c].every(Boolean);
  const numbers = (c: number): number => said[c].filter((s) => s.startsWith("#")).length / Math.max(1, rows.length);
  /** 1, 2, 3 …: a place in a list, which another row has tomorrow. */
  const count = (c: number): boolean => said[c].every((s, r) => s === `#${r + 1}`) || (said[c].every((s, r) => !r || Number(s.slice(1)) >= Number(said[c][r - 1].slice(1))) && Number(said[c][0]?.slice(1)) <= 1 && Number(said[c].at(-1)?.slice(1)) <= rows.length);
  const long = (c: number): boolean => column(rows, c).reduce((n, s) => n + s.length, 0) / Math.max(1, rows.length) > 120;
  const all = columns.map((_, c) => c), alone = all.filter((c) => filled(c) && whole([c]));
  const words = alone.filter((c) => numbers(c) < 0.5 && !long(c));
  const best = words.find((c) => NAMING.test(columns[c].trim())) ?? words[0] ?? alone.find((c) => NAMING.test(columns[c].trim()) && !count(c));
  if (best !== undefined) return [best];
  const some = all.filter((c) => filled(c) && numbers(c) < 0.5 && !long(c));
  for (const a of some) for (const b of some) if (a < b && whole([a, b])) return [a, b];
  for (const a of some) for (const b of some) for (const c of some) if (a < b && b < c && whole([a, b, c])) return [a, b, c];
  // Figures alone: the year of a table of years.
  const figure = alone.find((c) => !count(c));
  return figure === undefined ? all : [figure];
}
const keyFor = (row: readonly string[], key: readonly number[], points: readonly Point[]): string => { const k = key.map((c) => saidBy(row[c] ?? "", points[c])); return k.some(Boolean) ? k.join("\u0001") : ""; };
/** The rows of each key. A row with nothing in the key is in none. */
function byKey(keys: readonly string[]): Map<string, number[]> { const m = new Map<string, number[]>(); keys.forEach((k, r) => { if (!k) return; const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }); return m; }

// ------------------------------------------------------------------ the page as before?

/** Where each followed column is in the page's table now, or why it cannot be told. */
function layout(was: Followed, page: PageRows, anyway: boolean): { at: number[]; fresh: string[] } | { why: Pause; words: string } {
  const names = namesApart(page.columns), at = was.columns.map((c, i) => (was.header && page.header ? names.findIndex((n) => fold(n) === fold(c.page)) : i < names.length ? i : -1));
  // Columns the person did not tick at the start are not new.
  const known = new Set(was.all.map(fold)), other = page.header ? names.filter((n) => !known.has(fold(n))) : [];
  if (anyway && at.some((c) => c >= 0)) return { at, fresh: [] };
  if (was.header !== page.header) return { why: "columns", words: was.header ? "The table on the page no longer names its columns." : "The table on the page names its columns now, and did not before." };
  if (!was.header && names.length !== was.all.length) return { why: "columns", words: `The table on the page had ${was.all.length} columns and has ${names.length} now, without names to tell them apart by.` };
  const lost = was.columns.filter((_, i) => at[i] < 0).map((c) => c.page);
  if (lost.length) return { why: "columns", words: `The table on the page has no ${lost.length > 1 ? "columns" : "column"} ${quoted(lost)} any more.${other.length ? ` It has ${quoted(other)} now.` : ""}` };
  return { at, fresh: other };
}

const FEW = 5;
/** The same names over something else: a column that was put in, two that changed places, other money, another way to write numbers. */
function holdsOther(was: Followed, before: readonly string[][], now: readonly string[][], pairs: readonly (readonly [number, number])[]): { why: Pause; words: string } | null {
  for (const [c, { page: name }] of was.columns.entries()) {
    const a = column(before, c).filter((s) => s.trim()), b = column(now, c).filter((s) => s.trim());
    const na = a.map((s) => readNumber(s) ?? readNumber(s, true)), nb = b.map((s) => readNumber(s) ?? readNumber(s, true)), share = (l: readonly unknown[]): number => l.filter(Boolean).length / Math.max(1, l.length);
    if (a.length >= FEW && b.length >= FEW) {
      if (share(na) >= 0.8 && share(nb) < 0.3) return { why: "kind", words: `“${name}” held numbers on the page and holds words now, so its columns may have changed places.` };
      if (share(na) < 0.2 && share(nb) > 0.7) return { why: "kind", words: `“${name}” held words on the page and holds numbers now, so its columns may have changed places.` };
    }
    const sign = (l: readonly (Num | null)[]): string => { const m = new Map<string, number>(), some = l.filter((n): n is Num => !!n); for (const n of some) m.set(n.sign, (m.get(n.sign) ?? 0) + 1); const top = [...m].sort((x, y) => y[1] - x[1])[0]; return top && top[1] >= some.length * 0.8 ? top[0] : ""; };
    const sa = sign(na), sb = sign(nb);
    if (sa && sb && sa !== sb) return { why: "money", words: `“${name}” was in ${sa} on the page and is in ${sb} now.` };
    const pa = pointsOf(a), pb = pointsOf(b), digits = (s: string): string => s.replace(/\D/g, "");
    let both = 0, turned = 0;
    for (const [x, y] of pairs) { const s = before[x][c] ?? "", t = now[y][c] ?? ""; if (!digits(s) || !digits(t)) continue; both++; if (s !== t && digits(s) === digits(t) && /\d[.,]\d/.test(s) && /\d[.,]\d/.test(t) && s.replace(/[^.,]/g, "") !== t.replace(/[^.,]/g, "")) turned++; }
    if ((pa && pb && pa !== pb) || (turned >= 3 && turned * 2 >= both)) {
      const like = pairs.find(([x, y]) => (before[x][c] ?? "") !== (now[y][c] ?? "") && digits(before[x][c] ?? "") === digits(now[y][c] ?? "") && digits(now[y][c] ?? "")), show = (l: readonly string[], p: Point): string => l.find((s) => pointOf(s) === p) ?? l[0] ?? "";
      const [s, t] = like ? [before[like[0]][c], now[like[1]][c]] : [show(a, pa), show(b, pb)];
      return { why: "numbers", words: `The page writes the numbers in “${name}” another way now: ${t} where it was ${s}.` };
    }
  }
  return null;
}

// ------------------------------------------------------------------ the update

/** What is kept at the start: the page's table went into the file as it is. `took`: the columns the person ticked. */
export function follow(page: PageRows, took: readonly number[], names: readonly string[], key?: readonly number[]): Followed {
  const apart = namesApart(page.columns), rows = page.rows.map((r) => took.map((c) => r[c] ?? "")), columns = took.map((c, i) => ({ page: apart[c], file: names[i] }));
  return { v: 1, columns, header: page.header, all: apart, rows, gone: 0, key: key?.length ? [...key] : keyOf(columns.map((c) => c.page), rows), names: [...names], out: [] };
}

/** Whether a file is the one that follows the page, for one the person points at: its columns by their names, and at least half of the rows. */
export function holds(sheet: FileSheet, was: Followed): boolean {
  const names = sheet.columns.map((c) => fold(c.name)), at = was.columns.map((c) => names.indexOf(fold(c.file)));
  if (was.key.some((k) => at[k] < 0) || (at.length > was.key.length && at.every((c, i) => c < 0 || was.key.includes(i)))) return false;
  const keys = (rows: readonly (readonly string[])[]): Set<string> => { const points = was.columns.map((_, c) => pointsOf(column(rows, c))); return new Set(rows.map((r) => keyFor(r, was.key, points)).filter(Boolean)); };
  const there = keys(Array.from({ length: sheet.rows }, (_, r) => at.map((c) => (c < 0 ? "" : sheet.text(r, c))))), had = [...keys(was.rows)].filter((k) => !was.out.includes(k)), found = had.filter((k) => there.has(k)).length;
  return found > 0 && found * 2 >= had.length;
}

/**
 * One update. `stamp` is "2026-12-24 16:58", what the marks of this update begin with. `anyway`: the person saw why it was paused and
 * wants the page as it is now; what cannot be found is then no longer followed.
 */
export function merge(sheet: FileSheet, was: Followed, page: PageRows, stamp: string, anyway = false): Merged {
  const found = layout(was, page, anyway);
  if ("why" in found) return found;
  if (anyway && was.key.some((k) => found.at[k] < 0)) return { why: "key", words: `Rows go by ${quoted(was.key.filter((k) => found.at[k] < 0).map((k) => was.columns[k].page))}, which the page no longer has. Start again from the page.` };
  const now = page.rows.map((r) => found.at.map((c) => (c < 0 ? "" : r[c] ?? "")));
  const points = was.columns.map((_, c) => pointsOf(column(was.rows, c))), pointsNow = was.columns.map((_, c) => pointsOf(column(now, c)) || points[c]);
  const before = was.rows.map((r) => keyFor(r, was.key, points)), here = now.map((r) => keyFor(r, was.key, pointsNow)), old = byKey(before), fresh = byKey(here);

  const onPage = was.rows.length - was.gone, pairs: [number, number][] = [];
  for (const [k, [r]] of fresh) { const o = old.get(k); if (o?.length === 1 && fresh.get(k)?.length === 1) pairs.push([o[0], r]); }
  if (!anyway) {
    const other = holdsOther(was, was.rows, now, pairs);
    if (other) return other;
    const some = [...fresh.keys()].filter((k) => old.has(k)).length, least = Math.min(new Set(before.slice(0, onPage).filter(Boolean)).size, fresh.size);
    if (onPage >= FEW && !now.length) return { why: "rows", words: "The table on the page has no rows now." };
    if (onPage >= FEW && now.length >= FEW && some < least * 0.2) return { why: "rows", words: `Almost none of the rows on the page are ones it had before, going by ${quoted(was.key.map((k) => was.columns[k].page))}.` };
  }

  // The file as it is now: the columns by their names, the rows by what they are called.
  const names = sheet.columns.map((c) => c.name), called = was.columns.map((c) => c.file), known: Known = { as: Object.fromEntries(called.map((f) => [f, f])), names: was.names };
  const cols = placesOf(called, names, known);
  if (was.key.some((k) => cols[k] < 0)) return { why: "file", words: `The file has no column ${quoted(was.key.filter((k) => cols[k] < 0).map((k) => was.columns[k].file))} any more, and rows go by it.` };
  const mine = Array.from({ length: sheet.rows }, (_, r) => cols.map((c) => (c < 0 ? "" : sheet.text(r, c)))), pointsMine = was.columns.map((_, c) => pointsOf(column(mine, c)) || points[c]);
  const there = byKey(mine.map((r) => keyFor(r, was.key, pointsMine))), left = new Set(was.out);
  const missing = [...old.keys()].filter((k) => !there.has(k) && !left.has(k));
  if (!anyway && old.size - left.size >= FEW && missing.length > (old.size - left.size) / 2) return { why: "file", words: `Most of the rows that came from the page are not in the file any more, going by ${quoted(was.key.map((k) => was.columns[k].file))}.` };
  for (const k of missing) left.add(k);

  const said: Said = { changed: 0, added: 0, gone: 0, back: 0, kept: 0, alike: 0, fresh: found.fresh };
  const cells: { row: number; col: number; text: string }[] = [], marks = new Map<number, string>(), goneNow: string[][] = [], wasGone = new Set(before.slice(onPage).filter(Boolean));
  let next = sheet.rows;
  const add = (r: number): void => { const row = next++; for (const [c, t] of now[r].entries()) if (cols[c] >= 0 && t) cells.push({ row, col: cols[c], text: t }); marks.set(row, "New"); said.added++; };
  for (const [k, rows] of fresh) {
    if (left.has(k)) continue;
    const o = old.get(k), m = there.get(k);
    if (!o && !m) { for (const r of rows) add(r); continue; }
    if (rows.length > 1 || (o && o.length > 1) || (m && m.length > 1)) { if (rows.length !== (o?.length ?? 0) || rows.some((r, i) => o && now[r].some((t, c) => !sameCell(t, was.rows[o[i]][c] ?? "", pointsNow[c], points[c])))) said.alike += rows.length; continue; }
    const r = rows[0], row = m?.[0] ?? -1, from = o ? was.rows[o[0]] : null, changed: string[] = [], kept: string[] = [];
    for (const c of was.columns.keys()) {
      const t = now[r][c], have = mine[row][c];
      if (cols[c] < 0 || found.at[c] < 0 || was.key.includes(c) || sameCell(t, have, pointsNow[c], pointsMine[c])) continue;
      const b = from?.[c];
      // A row they had written themselves: only what they left empty comes from the page.
      if (b === undefined) { if (!have.trim()) cells.push({ row, col: cols[c], text: t }); continue; }
      if (sameCell(t, b, pointsNow[c], points[c])) continue;
      if (sameCell(have, b, pointsMine[c], points[c])) { cells.push({ row, col: cols[c], text: inStyle(t, b, have, pointsNow[c], pointsMine[c]) }); changed.push(`${names[cols[c]]} was ${have.replace(/\s+/g, " ").trim().slice(0, 80) || "empty"}`); }
      else { kept.push(`${names[cols[c]]} on the page is ${t.replace(/\s+/g, " ").trim().slice(0, 80) || "empty"}`); said.kept++; }
    }
    const list = (l: readonly string[]): string => l.slice(0, 3).join(", ") + (l.length > 3 ? ` and ${l.length - 3} more` : "");
    if (wasGone.has(k)) said.back++;
    if (changed.length) said.changed++;
    const words = [wasGone.has(k) ? "Back on the page" : "", changed.length ? `Changed: ${list(changed)}` : "", kept.length ? `Yours kept: ${list(kept)}` : ""].filter(Boolean);
    if (words.length) marks.set(row, words.join(". "));
  }
  for (const [k, rows] of old) {
    if (fresh.has(k) || left.has(k)) continue;
    // Its last words are kept, so it goes on from them when it is back. Of a page that was not read to its end nothing is said.
    for (const r of rows) goneNow.push(was.rows[r]);
    if (page.part || wasGone.has(k)) continue;
    for (const row of there.get(k) ?? []) { marks.set(row, "Not on the page"); said.gone++; }
  }

  // The column that says so comes with the first thing to say, and not again once the person took it out.
  let mark = was.mark, at = mark ? placesOf([MARK], names, { as: { [MARK]: mark }, names: was.names })[0] : -1, columns: SheetChanges["columns"];
  if (mark) mark = at < 0 ? "" : names[at];
  if (marks.size && mark === undefined) { at = names.length; mark = namesApart([...names, MARK])[at]; columns = [...sheet.columns.map((c, col) => ({ col, name: c.name })), { col: at, name: mark }]; }
  const ours = was.wrote && new Set(was.wrote), wrote = new Set<string>(), isOurs = (have: string): boolean => MARKED.test(have) && (!ours || ours.has(sum(have)));
  if (at >= 0) {
    if (!columns) for (let row = 0; row < sheet.rows; row++) { const have = marks.has(row) ? "" : sheet.text(row, at).trim(); if (have && isOurs(have)) wrote.add(sum(have)); }
    for (const [row, words] of marks) {
      const have = columns || row >= sheet.rows ? "" : sheet.text(row, at).trim(), text = `${stamp} ${words}`.trim();
      if (!have || isOurs(have)) { cells.push({ row, col: at, text }); wrote.add(sum(text)); }
    }
  }
  const file = columns ? columns.map((c) => c.name) : names;
  // A page's row with nothing in its key is not followed, and one that is only partly read keeps what it had.
  const followed = was.columns.map((c, i) => ({ page: c.page, file: cols[i] >= 0 ? names[cols[i]] : c.file, on: cols[i] >= 0 && found.at[i] >= 0 })), keep = followed.map((c, i) => (c.on ? i : -1)).filter((i) => i >= 0);
  return {
    changes: cells.length ? { sheet: 0, cells, ...(columns ? { columns } : {}) } : null, said,
    next: {
      ...was, columns: keep.map((i) => ({ page: followed[i].page, file: followed[i].file })), header: page.header, all: namesApart(page.columns), rows: [...now, ...goneNow].map((r) => keep.map((i) => r[i])), gone: goneNow.length,
      key: was.key.map((k) => keep.indexOf(k)), names: file, out: [...left].slice(-OUT_MAX), ...(mark === undefined ? {} : { mark, wrote: [...wrote] }),
    },
  };
}
