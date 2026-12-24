// A frame, or a whole board, as a table in a CSV file, read back and brought up to date (Labs, `labsOutAndBack`;
// docs/design/boards-out-and-back.md). The file is a person's own from then on: they sort it, add columns, open it in a spreadsheet and
// save it there. So this never writes it anew: it knows where each cell stands in the text, and an edit replaces those cells and
// leaves every other character as it is (as copyNote.ts does in a note).
//
//   Group,Note,Owner,Due                  the frame, the words, and a column for each "Name: value" most stickies carry
//   Shortlist,Book the venue,Ann,Friday   one row for each sticky, shape or text box
//
// A sticky's words and its row are one another's exact reverse: `apart` takes "Owner: Ann" out of the words, `together` puts it back
// under them. On both sides the lines are compared in that one order, so a sticky that names Due before Owner is not a change.
//
// Read back, the board's columns are found by their headings, and a heading a person renamed by what is under it. Everything else in the
// file is theirs. What a table cannot say is not a change: the order of rows, an empty frame, a column of ours that was taken away.
//
// The CSV itself is read here and not with ui/tables: that package opens a file to show it, 62 KB of it with Excel files, and saves typed
// cells and rows at the end, but takes no row away and puts none in between. The rules of its csv.ts are followed for quotes and separators.
//
// Pure: no DOM, no host.
import { COLUMN_LIMITS, type CopyColumns, type CopyLine } from "./copies";
import type { BoardRead } from "./copyBoard";
import { overWords, type NoteGroup } from "./copyNote";
import { compare, nextBase, tidy, type Change, type InStep, type Made, type OtherEdit, type OtherSide, type Picks, type Place } from "./inStep";
import type { ShapeId } from "./model";

/** The most rows that are compared: past this it is a table of its own and not a board's. */
export const TABLE_ROWS = 2000;
const GROUP = "Group", NOTE = "Note";
/** What a table is read with when its record does not say. */
export const PLAIN_COLUMNS: CopyColumns = { words: NOTE, group: GROUP, parts: [] };

// ------------------------------------------------------------------ words, and the parts of them that are columns

const breaks = (words: string): string[] => words.replace(/\r\n?/g, "\n").split("\n");
/** Words as they are compared: row by row, whatever the space around and between them. */
export const sameInTable = (words: string): string => breaks(words).map(tidy).filter(Boolean).join("\n");
/** "Owner: Ann". A time ("9:30") and an address ("https://…") have no space after the colon. */
const PART = /^(\p{L}(?:[^:]{0,38}[^:\s])?):\s+(\S.*)$/u;
const partOf = (row: string): [string, string] | null => { const m = PART.exec(row.trim()); return m ? [m[1] as string, tidy(m[2] as string)] : null; };

interface Apart { /** The words without the parts. */ rest: string; values: ReadonlyMap<string, string>; /** Which row each part stood in. */ rows: ReadonlyMap<number, string> }
/** Takes the named parts out of a sticky's words. The first row is never one, and a name given twice stays where it is. */
function apart(words: string, names: ReadonlySet<string>): Apart {
  const all = breaks(words), first = all.findIndex((r) => r.trim()), found = new Map<string, { row: number; value: string }[]>();
  if (names.size && first >= 0) all.forEach((r, row) => { const p = row > first ? partOf(r) : null; if (p && names.has(p[0])) found.set(p[0], [...(found.get(p[0]) ?? []), { row, value: p[1] }]); });
  const values = new Map<string, string>(), rows = new Map<number, string>();
  for (const [name, at] of found) { const [one, more] = at; if (one && !more) { values.set(name, one.value); rows.set(one.row, name); } }
  return { rest: all.filter((_, i) => !rows.has(i)).join("\n").trim(), values, rows };
}
const together = (rest: string, parts: readonly string[], values: ReadonlyMap<string, string>): string => [rest, ...parts.flatMap((n) => { const v = values.get(n); return v ? [`${n}: ${v}`] : []; })].filter(Boolean).join("\n");

/** The names that become columns: when at least three stickies, and at least half of them, carry a part whose name comes back. */
export function partsIn(items: readonly string[]): string[] {
  const each = items.map((words) => { const all = breaks(words), first = all.findIndex((r) => r.trim()); return new Set(all.flatMap((r, i) => (i > first ? partOf(r)?.[0] ?? [] : []))); });
  const times = new Map<string, number>();
  for (const names of each) for (const n of names) times.set(n, (times.get(n) ?? 0) + 1);
  // Two headings that differ only in their capitals could not be told apart in the file.
  const taken = new Set([GROUP, NOTE].map(headKey)), names = [...times].flatMap(([n, k]) => (k > 1 && !taken.has(headKey(n)) && taken.add(headKey(n)) ? [n] : [])).slice(0, COLUMN_LIMITS.parts);
  const carry = each.filter((e) => names.some((n) => e.has(n))).length;
  return carry >= 3 && carry * 2 >= items.length ? names : [];
}

// ------------------------------------------------------------------ cells

/**
 * What a spreadsheet would work out instead of showing, unless it is a plain number. An apostrophe in front keeps it words, as Tables
 * writes its own answers (apps/tables/src/answerFile.ts), and here for "-2+3" too; read back, that one apostrophe is taken off again.
 */
const FORMULA = /^[\s']*[=+\-@＝＋－＠]/, NUMBER = /^[+-]?\d[\d.,]*%?$/;
const risky = (s: string): boolean => FORMULA.test(s) && !NUMBER.test(s);
export const guard = (s: string): string => (risky(s) ? `'${s}` : s);
export const unguard = (s: string): string => (s.startsWith("'") && risky(s.slice(1)) ? s.slice(1) : s);

const MARKS = [",", ";", "\t", "|"] as const;
/** In quotes when it holds any separator, not only this file's: a spreadsheet set to another language splits at its own. */
const cell = (s: string, quoted = false): string => (quoted || /[",;|\t\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/\r\n?/g, "\n").replaceAll('"', '""')}"` : s);

/** A frame's name in the table. Two frames of one name could not be told apart there, so the second is "Later (2)". */
function titlesOf(lines: readonly CopyLine[], base: readonly CopyLine[], top: ShapeId | null): Map<ShapeId, string> {
  const out = new Map<ShapeId, string>(), used = new Set<string>(), was = new Map(base.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words]));
  const heads = lines.filter((l) => l.shape === l.frame), put = (id: ShapeId, title: string) => { out.set(id, title); used.add(title); };
  for (const h of heads) if (h.shape === top) put(h.shape, tidy(h.words));
  // The number it had stays with it, whichever is read first now.
  for (const h of heads) { const title = tidy(h.words), had = was.get(h.shape); if (!out.has(h.shape) && had !== undefined && !used.has(had) && (had === title || (had.startsWith(title) && /^ \(\d+\)$/.test(had.slice(title.length))))) put(h.shape, had); }
  for (const h of heads) {
    if (out.has(h.shape)) continue;
    const title = tidy(h.words);
    let name = title;
    for (let n = 2; used.has(name); n++) name = `${title} (${n})`;
    put(h.shape, name);
  }
  return out;
}

/** The whole table, and the words each shape has in it. A frame with no words in it has no row, so it is not in the table. */
export function writeTable(groups: readonly NoteGroup[], top: ShapeId | null): { text: string; lines: CopyLine[]; table: CopyColumns } {
  const items = groups.flatMap((g) => g.items), names = partsIn(items.map((i) => i.words)), known = new Set(names);
  const titles = titlesOf(groups.flatMap((g) => (g.frame ? [{ shape: g.frame, frame: g.frame, words: g.title }] : [])), [], top);
  const grouped = groups.some((g) => g.frame && g.frame !== top && g.items.length), rows = [[...(grouped ? [GROUP] : []), NOTE, ...names]], lines: CopyLine[] = [];
  for (const g of groups) {
    const title = g.frame ? titles.get(g.frame) ?? "" : "";
    if (g.frame && (g.items.length || g.frame === top)) lines.push({ shape: g.frame, frame: g.frame, words: title });
    for (const i of g.items) {
      const { rest, values } = apart(i.words, known);
      rows.push([...(grouped ? [g.frame === top ? "" : title] : []), rest, ...names.map((n) => values.get(n) ?? "")]);
      lines.push({ shape: i.shape, frame: i.frame, words: together(rest, names, values) });
    }
  }
  // The mark in front tells Excel that the letters are not in an older alphabet.
  return { text: `\ufeff${rows.map((r) => `${r.map((c) => cell(guard(c))).join(",")}\r\n`).join("")}`, lines, table: { words: NOTE, group: grouped ? GROUP : null, parts: names.map((n) => ({ name: n, head: n })) } };
}

// ------------------------------------------------------------------ what is there

/** One row as it stands in the text: its cells from here up to there, its end, and where the next one starts. */
interface Row { cells: { from: number; to: number }[]; from: number; to: number; next: number; /** Something is in it. */ full: boolean }

/** The rows of a file, as ui/tables/src/file/csv.ts `split` reads them; empty ones are kept in their place. */
function rowsIn(text: string, start: number, delim: string): Row[] {
  const rows: Row[] = [], n = text.length;
  let i = start, quotes = true;
  while (i < n) {
    const row: Row = { cells: [], from: i, to: i, next: i, full: false };
    for (;;) {
      const from = i;
      let stop = -1;
      if (quotes && text[i] === '"') {
        let q = text.indexOf('"', i + 1);
        while (q >= 0 && text[q + 1] === '"') q = text.indexOf('"', q + 2);
        if (q < 0) quotes = false; // A quote that never closes is a character like any other, and so are those after it.
        else {
          let e = q + 1;
          while (text[e] === " " && delim !== " ") e++;
          // Anything else after the closing quote: the cell only starts with one, as in "Big" Tom.
          if (e >= n || text[e] === delim || text[e] === "\n" || text[e] === "\r") { stop = e; row.full ||= q > from + 1; }
        }
      }
      if (stop < 0) { stop = i; while (stop < n && text[stop] !== delim && text[stop] !== "\n" && text[stop] !== "\r") stop++; row.full ||= !!text.slice(from, stop).trim(); }
      row.cells.push({ from, to: stop });
      i = stop;
      if (text[i] !== delim) break;
      i++;
    }
    row.to = i;
    if (i < n) i += text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1;
    row.next = i;
    rows.push(row);
  }
  return rows;
}
const unquoted = (raw: string): string => {
  const s = raw.trimEnd(), inner = s.slice(1, -1);
  return s.length < 2 || s[0] !== '"' || !s.endsWith('"') || inner.replaceAll('""', "").includes('"') ? raw : inner.replaceAll('""', '"');
};

const headKey = (s: string): string => tidy(s).toLowerCase();
/** A heading may stand under a few lines of title. */
const HEAD_ROWS = 20;

/** Where the file's own first row starts, behind the mark in front and Excel's line that names the separator, and what that line names. */
function startOf(text: string): { start: number; named: string | null } {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0, line = /^"?sep=([^\r\n])"?(?:\r\n|\r|\n)/i.exec(text.slice(start, start + 12));
  return { start: start + (line?.[0].length ?? 0), named: line?.[1] ?? null };
}

/** A file nobody told us about: its headings and every cell under them, to choose from which columns a board is made (tableToBoard.ts). */
export interface TableLook { delim: string; /** The row of headings. */ head: number; heads: string[]; rows: string[][] }
export function lookOver(text: string): TableLook | null {
  const { start, named } = startOf(text);
  let best: { delim: string; rows: Row[]; score: number } | null = null;
  // A tie goes to the separator a person is least likely to write inside a cell, as in ui/tables: "1,5;2,5" is two numbers and not three.
  for (const delim of named ? [named] : ["\t", ";", "|", ","]) {
    const rows = rowsIn(text, start, delim), first = rows.filter((r) => r.full).slice(0, 100), times = new Map<number, number>();
    for (const r of first) if (r.cells.length > 1) times.set(r.cells.length, (times.get(r.cells.length) ?? 0) + 1);
    const even = Math.max(0, ...times.values()), some = [...times.values()].reduce((a, b) => a + b, 0), score = even + (some - even) / 2;
    // A mark in a few rows only is punctuation.
    if (delim === "," || named ? !best || score > best.score : score > (best?.score ?? 0) && score >= first.length * 0.3) best = { delim, rows, score };
  }
  if (!best) return null;
  const { rows, delim } = best, cells = (r: Row) => r.cells.map((c) => unguard(unquoted(text.slice(c.from, c.to)))), full = rows.flatMap((r, i) => (r.full ? [i] : []));
  // A title over the table fills one cell; the headings fill most.
  const near = full.slice(0, HEAD_ROWS).map((i) => ({ i, filled: cells(rows[i] as Row).filter((c) => c.trim()).length })), most = Math.max(0, ...near.map((n) => n.filled));
  const head = near.find((n) => n.filled * 2 >= most)?.i;
  return head === undefined ? null : { delim, head, heads: cells(rows[head] as Row).map(tidy), rows: full.filter((i) => i > head).map((i) => cells(rows[i] as Row)) };
}
export const headingKey = headKey;

export interface TableRead {
  text: string; delim: string; eol: string;
  rows: readonly Row[];
  /** The row of headings, and where the board's columns are now; null for one that is not there. */
  head: number; words: number; group: number | null; parts: readonly (number | null)[];
  /** The columns under the headings they have now; one that is not there keeps the heading it had. */
  columns: CopyColumns;
}

/**
 * A file's text as rows and columns, or null when no column of it holds the words. `base` is what both sides had last: a column whose
 * heading is not found is known by it. `top` is the frame the table is about, whose own lines name no group.
 */
export function readTable(text: string, columns: CopyColumns, base: readonly CopyLine[], top: ShapeId | null): TableRead | null {
  const { start, named } = startOf(text), names = new Set(columns.parts.map((p) => p.name)), wanted = [columns.words, columns.group, ...columns.parts.map((p) => p.head)];
  const split = base.filter((l) => l.shape !== l.frame).map((l) => ({ ...apart(l.words, names), frame: l.frame })), title = new Map(base.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words]));
  /** What stood in each of those columns. */
  const held = [split.map((l) => l.rest), columns.group === null ? [] : split.flatMap((l) => (l.frame && l.frame !== top ? title.get(l.frame) ?? [] : [])), ...columns.parts.map((p) => split.flatMap((l) => l.values.get(p.name) ?? []))].map((list) => list.map(sameInTable).filter(Boolean));
  let best: { read: TableRead; found: number } | null = null;
  for (const delim of named ? [named] : MARKS) {
    const rows = rowsIn(text, start, delim), full = rows.flatMap((r, i) => (r.full ? [i] : [])), at = (i: number, c: number) => { const p = rows[i]?.cells[c]; return p ? unquoted(text.slice(p.from, p.to)) : ""; };
    const headings = (i: number) => (rows[i]?.cells ?? []).map((_, c) => headKey(unguard(at(i, c)))), near = full.slice(0, HEAD_ROWS);
    const head = near.find((i) => headings(i).includes(headKey(columns.words))) ?? near.find((i) => headings(i).some((h) => h && wanted.some((w) => w !== null && headKey(w) === h))) ?? full[0];
    if (head === undefined) continue;
    const there = headings(head), used = new Set<number>(), under = full.filter((i) => i > head).slice(0, TABLE_ROWS);
    const places = wanted.map((w) => { const c = w === null ? -1 : there.findIndex((h, k) => h === headKey(w) && !used.has(k)); if (c < 0) return null; used.add(c); return c; });
    const found = places.filter((p) => p !== null).length;
    // A heading that is not there may have another name now: most of what stood under it still does.
    places.forEach((p, k) => {
      const had = held[k] ?? [], set = new Set(had);
      if (p !== null || !had.length || wanted[k] === null) return;
      let most = Math.max(1, had.length / 2), here = -1;
      there.forEach((_, c) => {
        if (used.has(c) || set.has(sameInTable(unguard(at(head, c))))) return;
        const hits = under.filter((i) => set.has(sameInTable(unguard(at(i, c))))).length;
        if (hits >= most) { most = hits + 0.5; here = c; }
      });
      if (here >= 0) { used.add(here); places[k] = here; }
    });
    const [words, group, ...parts] = places;
    if (words === null || words === undefined || (best && best.found >= found)) continue;
    const called = (c: number | null | undefined, was: string) => (c === null || c === undefined ? was : (tidy(unguard(at(head, c))) || was).slice(0, COLUMN_LIMITS.head)), first = rows[head] as Row;
    best = { found, read: {
      text, delim, eol: text.slice(first.to, first.next) || "\r\n", rows, head, words, group: group ?? null, parts,
      columns: { words: called(words, columns.words), group: columns.group === null ? null : called(group, columns.group), parts: columns.parts.map((p, k) => ({ name: p.name, head: called(parts[k], p.head) })) },
    } };
    if (found === wanted.filter((w) => w !== null).length) break;
  }
  return best?.read ?? null;
}

const rawAt = (t: TableRead, row: number, col: number): string => { const p = t.rows[row]?.cells[col]; return p ? t.text.slice(p.from, p.to) : ""; };
const cellAt = (t: TableRead, row: number, col: number | null | undefined): string => (col === null || col === undefined ? "" : unguard(unquoted(rawAt(t, row, col))));
const present = (t: TableRead): string[] => t.columns.parts.flatMap((p, k) => (t.parts[k] === null ? [] : [p.name]));
const every = (t: TableRead): Set<string> => new Set(t.columns.parts.map((p) => p.name));
/** Words in the one order both sides are compared in. A part whose column was taken away is on the board alone, and not told of. */
const settled = (t: TableRead, words: string): string => { const a = apart(words, every(t)); return together(a.rest, present(t), a.values); };
/** What the board's columns hold in one row, as a sticky's words; "" when its words are empty, whatever else is in the row. */
const wordsIn = (t: TableRead, row: number): string => {
  const words = cellAt(t, row, t.words).trim();
  return words && settled(t, together(words, present(t), new Map(t.columns.parts.map((p, k) => [p.name, tidy(cellAt(t, row, t.parts[k]))]))));
};
const bodyRows = (t: TableRead): number[] => t.rows.flatMap((r, i) => (i > t.head && r.full ? [i] : []));
/** The rows that are lines of the board. */
const lineRows = (t: TableRead): number[] => bodyRows(t).filter((i) => cellAt(t, i, t.words).trim());
export const tooLong = (t: TableRead): boolean => bodyRows(t).length > TABLE_ROWS;

/** The group a row stands in: "" for none, and for the frame the table is about. */
const TOP = "g0";
const groupIn = (t: TableRead, row: number, top: string | null): string => { const g = tidy(cellAt(t, row, t.group)); return g === top ? "" : g; };
/** The table's lines and groups as they are compared; `top` is the name of the frame it is about, whose rows stand in no group. */
export function tableSide(t: TableRead, top: string | null): OtherSide {
  const groups = new Map<string, string>(), lines = lineRows(t).map((i) => { const g = groupIn(t, i, top); if (g) groups.set(g, `g:${g}`); return { key: `r${i}`, group: g ? `g:${g}` : TOP, words: wordsIn(t, i) }; });
  return { groups: [{ key: TOP, title: null }, ...[...groups].map(([title, key]) => ({ key, title }))], lines };
}

/** The first rows as a small picture of the table: its headings, then what is under them. */
export const firstRows = (t: TableRead, rows: number, cols: number): string[][] => {
  const shown = [t.group, t.words, ...t.parts].flatMap((c) => c ?? []).sort((a, b) => a - b).slice(0, cols);
  return [t.head, ...lineRows(t).slice(0, rows)].map((i) => shown.map((c) => cellAt(t, i, c).split("\n", 1)[0] ?? ""));
};

// ------------------------------------------------------------------ what is different

/** What is different between the board and its table, told apart by what both had when they were last the same. */
export function compareTable(t: TableRead, i: { base: readonly CopyLine[]; read: Pick<BoardRead, "lines">; top: ShapeId | null; holds?: (frame: ShapeId) => number; crowd?: boolean }): InStep {
  const { top, holds, crowd } = i, titles = titlesOf(i.read.lines, i.base, top), line = (l: CopyLine): CopyLine => ({ ...l, words: settled(t, l.words) });
  const board = i.read.lines.map((l) => (l.shape === l.frame ? { ...l, words: titles.get(l.shape) ?? l.words } : line(l))), base = i.base.map((l) => (l.shape === l.frame ? l : line(l)));
  let side = tableSide(t, top ? titles.get(top) ?? null : null);
  if (t.group === null && t.columns.group !== null) {
    // The column that said the frames is gone, so a line stands where the board has it: taking a column away moves nothing. Which line is
    // which is found first, as if there were no frames at all.
    const flat = (lines: readonly CopyLine[]) => lines.flatMap((l) => (l.shape !== l.frame ? [{ ...l, frame: top }] : l.shape === top ? [l] : [])), frameOf = new Map(board.map((l) => [l.shape, l.frame]));
    const found = compare({ base: flat(base), board: flat(board), other: side, top, same: sameInTable, crowd }).inner, at = new Map([...found.pairs.flatMap((p) => (p.other ? [[p.other.key, p.base.shape] as const] : [])), ...found.twins.map((w) => [w.key, w.board.shape] as const)]);
    const spot = (key: string) => { const s = at.get(key), f = s && frameOf.get(s); return f && f !== top ? `f:${f}` : TOP; };
    side = { groups: [{ key: TOP, title: null }, ...[...titles].flatMap(([id, title]) => (id === top ? [] : [{ key: `f:${id}`, title }]))], lines: side.lines.map((l) => ({ ...l, group: spot(l.key) })) };
  }
  const step = compare({ base, board, other: side, top, same: sameInTable, crowd, ...(holds ? { holds } : {}) });
  // A frame with nothing in it has no row, so its going says nothing by itself: only the rows do.
  const held = new Set(board.filter((l) => l.shape !== l.frame).map((l) => l.frame)), empty = (c: Change) => c.kind === "gone" && c.about === "group" && (c.to === "other" || !held.has(c.shape as ShapeId));
  // Nor is a group that no row names any more a heading taken away from lines that stay: each of them was given its new one.
  return { ...step, changes: step.changes.flatMap((c) => (empty(c) ? [] : [c.kind === "moved" && c.quiet ? { ...c, quiet: false, tick: true } : c])) };
}

/** The words both sides have after: as `nextBase`, without the frames the table has no row for. */
export function nextLines(step: InStep, picks: Picks, made: Made): CopyLine[] {
  const lines = nextBase(step, picks, made), held = new Set(lines.filter((l) => l.shape !== l.frame).map((l) => l.frame));
  return lines.filter((l) => l.shape !== l.frame || l.shape === step.inner.top || held.has(l.shape));
}

/** A line's new words from the table over a sticky's own: its rows keep their order and their characters, and what is no column stays. */
export function overSticky(t: TableRead, was: string, next: string): string {
  const names = every(t), old = apart(was, names), now = apart(next, new Set(present(t))), rows = breaks(was), here = new Set(present(t));
  const rest = overWords(old.rest, now.rest, { key: tidy, plain: (r) => r }).split("\n"), full = rest.filter((r) => r.trim()).length, before = (row: number) => rows.filter((r, i) => i < row && r.trim() && !old.rows.has(i)).length, last = before(rows.length);
  const kept = [...old.rows].sort((a, b) => a[0] - b[0]).flatMap(([row, name]) => {
    const v = now.values.get(name), text = !here.has(name) || (v !== undefined && v === old.values.get(name)) ? rows[row] ?? "" : v === undefined ? null : `${name}: ${v}`, at = before(row);
    return text === null ? [] : [{ at: at === last ? full : Math.min(at, full), text }];
  });
  for (const name of here) { const v = now.values.get(name); if (v !== undefined && !old.values.has(name)) kept.push({ at: full, text: `${name}: ${v}` }); }
  const out: string[] = [];
  let n = 0;
  for (const r of rest) { out.push(r); if (!r.trim()) continue; n++; out.push(...kept.filter((k) => k.at === n).map((k) => k.text)); }
  return out.join("\n");
}

// ------------------------------------------------------------------ changing it

/** The file with these edits done, everything else as it was, and the columns it has then. */
export function editTable(t: TableRead, edits: readonly OtherEdit[]): { text: string; columns: CopyColumns } {
  const typed = new Map<number, Map<number, string>>(), gone = new Set<number>(), news = new Map<number, { shape: ShapeId; cells: Map<number, string> }[]>(), columns: CopyColumns = { ...t.columns, parts: [...t.columns.parts] };
  const put = (row: number, col: number, words: string) => { const r = typed.get(row) ?? new Map<number, string>(); typed.set(row, r); r.set(col, words); };
  const rowOf = (key: string) => Number(key.slice(1)), body = bodyRows(t), names = new Set(present(t));
  let group = t.group;
  /** The column that says the frame: made after all the others when the table never had one. One that was taken away is not made again. */
  const groupColumn = (): number | null => {
    if (group !== null || columns.group !== null) return group;
    group = t.rows.reduce((n, r) => Math.max(n, r.cells.length), 0);
    const there = new Set((t.rows[t.head]?.cells ?? []).map((_, c) => headKey(cellAt(t, t.head, c))));
    let name = GROUP;
    for (let n = 2; there.has(headKey(name)); n++) name = `${GROUP} ${n}`;
    columns.group = name;
    put(t.head, group, name);
    return group;
  };
  const renamed = new Map(edits.flatMap((e) => (e.do === "name" ? [[e.group, tidy(e.words)] as const] : [])));
  const titleOf = (to: Place): string => (to.id === "" || to.group === TOP ? "" : to.group ? renamed.get(to.group) ?? to.group.replace(/^g:/, "") : tidy(to.title));
  const cellsFor = (words: string): Map<number, string> => { const a = apart(words, names); return new Map([[t.words, a.rest], ...t.columns.parts.flatMap((p, k) => { const c = t.parts[k]; return c === null || c === undefined ? [] : [[c, a.values.get(p.name) ?? ""] as [number, string]]; })]); };

  for (const e of edits) if (e.do === "name" && group !== null) for (const i of body) if (`g:${tidy(cellAt(t, i, group))}` === e.group) put(i, group, tidy(e.words));
  for (const e of edits) {
    if (e.do === "remove") gone.add(rowOf(e.key));
    if (e.do === "words") {
      const row = rowOf(e.key);
      // Only the cells that say something else. Where the words' cell holds a part of its own, all of them are written, or it would stand twice.
      const now = cellsFor(wordsIn(t, row)), mixed = sameInTable(cellAt(t, row, t.words)) !== sameInTable(now.get(t.words) ?? "");
      for (const [col, words] of cellsFor(e.words)) if (mixed || sameInTable(words) !== sameInTable(now.get(col) ?? "")) put(row, col, words);
    }
    if (e.do === "move") { const title = titleOf(e.to), col = title ? groupColumn() : group; if (col !== null) put(rowOf(e.key), col, title); }
    if (e.do === "add") {
      const cells = cellsFor(e.words), title = titleOf(e.to), col = title ? groupColumn() : null, after = e.after;
      if (col !== null) cells.set(col, title);
      const beside = after && "shape" in after ? [...news].find(([, list]) => list.some((x) => x.shape === after.shape))?.[0] : after ? rowOf(after.key) : undefined;
      const mates = title && group !== null ? body.filter((i) => tidy(cellAt(t, i, t.group)) === title) : title ? [] : body.filter((i) => !tidy(cellAt(t, i, t.group)));
      const at = beside ?? mates.at(-1) ?? body.at(-1) ?? t.head;
      news.set(at, [...(news.get(at) ?? []), { shape: e.shape, cells }]);
    }
  }

  /** Whether this column writes every cell in quotes, going by the last one that says. */
  const quoted = new Map<number, boolean>(), inQuotes = (col: number): boolean => {
    let q = quoted.get(col);
    if (q === undefined) { const said = [...body].reverse().map((i) => rawAt(t, i, col)).find((raw) => raw.trim() && !/[,;|\t\r\n]|""/.test(raw)); q = said?.startsWith('"') === true; quoted.set(col, q); }
    return q;
  };
  const write = (row: number | null, cells: ReadonlyMap<number, string>): string => {
    const own = row === null ? [] : (t.rows[row]?.cells ?? []).map((_, c) => rawAt(t, row, c)), wide = Math.max(own.length, row === null ? t.rows[t.head]?.cells.length ?? 1 : 0, ...[...cells].flatMap(([c, w]) => (w ? [c + 1] : [])));
    return Array.from({ length: wide }, (_, c) => { const w = cells.get(c), raw = own[c] ?? ""; return w === undefined ? raw : w ? cell(guard(w), raw ? raw.startsWith('"') : inQuotes(c)) : ""; }).join(t.delim);
  };
  const out: { body: string; eol: string }[] = [];
  t.rows.forEach((r, i) => {
    const cells = typed.get(i);
    if (!gone.has(i)) out.push({ body: cells ? write(i, cells) : t.text.slice(r.from, r.to), eol: t.text.slice(r.to, r.next) });
    for (const n of news.get(i) ?? []) out.push({ body: write(null, n.cells), eol: t.eol });
  });
  // The file ends as it did: with a line break or without.
  const lastRow = t.rows.at(-1), ends = !lastRow || lastRow.next > lastRow.to;
  const text = t.text.slice(0, t.rows[0]?.from ?? t.text.length) + out.map((r, i) => r.body + (i < out.length - 1 ? r.eol || t.eol : ends ? r.eol || t.eol : "")).join("");
  return { text, columns };
}
