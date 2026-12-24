// Compare two files (Labs): what differs between two texts or two tables, and how to say it. Pure: no imports.

/** Part of a line: `on` when these words are not in the other file's line. */
export interface Piece { text: string; on: boolean }
export type Row =
  | { kind: "same"; a: number; b: number; text: string }
  | { kind: "changed"; a: number; b: number; left: Piece[]; right: Piece[] }
  | { kind: "left"; a: number; text: string }
  | { kind: "right"; b: number; text: string };

/** How much work one comparison may do, so that two long files never hold up Files. */
const LEAF_CELLS = 1_000_000, ALL_CELLS = 12_000_000, PAIR_CELLS = 2_500, WORD_CELLS = 250_000;

type Pair = [a: number, b: number];

/** The lines both have, in order, between `a0..a1` and `b0..b1`: the longest run of them when that is cheap to find. */
function longest(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number, out: Pair[]) {
  const n = a1 - a0, m = b1 - b0, w = m + 1, t = new Uint16Array((n + 1) * w);
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) {
    t[x * w + y] = a[a0 + x] === b[b0 + y] ? (t[(x + 1) * w + y + 1] ?? 0) + 1 : Math.max(t[(x + 1) * w + y] ?? 0, t[x * w + y + 1] ?? 0);
  }
  for (let x = 0, y = 0; x < n && y < m;) {
    if (a[a0 + x] === b[b0 + y]) { out.push([a0 + x, b0 + y]); x++; y++; }
    else if ((t[(x + 1) * w + y] ?? 0) >= (t[x * w + y + 1] ?? 0)) x++;
    else y++;
  }
}

/** Lines that stand once in each side, in the longest order both keep: places that long texts can be split at. */
function anchors(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number): Pair[] {
  const seen = new Map<string, { a: number; b: number; an: number; bn: number }>();
  const at = (line: string) => { let s = seen.get(line); if (!s) { s = { a: -1, b: -1, an: 0, bn: 0 }; seen.set(line, s); } return s; };
  for (let i = a0; i < a1; i++) { const s = at(a[i] ?? ""); s.a = i; s.an++; }
  for (let i = b0; i < b1; i++) { const s = at(b[i] ?? ""); s.b = i; s.bn++; }
  const once = [...seen.values()].filter((s) => s.an === 1 && s.bn === 1).sort((x, y) => x.a - y.a);
  const ends: number[] = [], before = new Int32Array(once.length).fill(-1);
  for (let i = 0; i < once.length; i++) {
    const b = once[i]?.b ?? 0;
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((once[ends[mid] ?? 0]?.b ?? 0) < b) lo = mid + 1; else hi = mid; }
    before[i] = lo ? ends[lo - 1] ?? -1 : -1;
    ends[lo] = i;
  }
  const out: Pair[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i] ?? -1) { const s = once[i]; if (s) out.push([s.a, s.b]); }
  return out.reverse();
}

/** Every line the two have in common, matched in order. Longer texts are split at lines that stand once in each. */
export function matchLines(a: readonly string[], b: readonly string[]): Pair[] {
  const out: Pair[] = [];
  let left = ALL_CELLS;
  const todo: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  for (let next = todo.pop(); next; next = todo.pop()) {
    let [a0, a1, b0, b1] = next;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) out.push([--a1, --b1]);
    const cells = (a1 - a0) * (b1 - b0);
    if (!cells) continue;
    if (cells <= LEAF_CELLS && cells <= left && Math.min(a1 - a0, b1 - b0) < 65_535) { left -= cells; longest(a, b, a0, a1, b0, b1, out); continue; }
    const marks = anchors(a, b, a0, a1, b0, b1);
    if (!marks.length) continue;
    let x = a0, y = b0;
    for (const [i, j] of marks) { out.push([i, j]); todo.push([x, i, y, j]); x = i + 1; y = j + 1; }
    todo.push([x, a1, y, b1]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}

const WORDS = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const wordsOf = (line: string): string[] => line.match(WORDS) ?? [];
const joined = (pieces: Piece[]): Piece[] => {
  const out: Piece[] = [];
  for (const p of pieces) { const last = out.at(-1); if (last && last.on === p.on) last.text += p.text; else if (p.text) out.push({ ...p }); }
  // A lone space between two changed words belongs to the change, so one mark covers both.
  for (let i = 1; i < out.length - 1; i++) { const p = out[i]; if (p && !p.on && !p.text.trim()) p.on = true; }
  return out.reduce<Piece[]>((all, p) => { const last = all.at(-1); if (last && last.on === p.on) last.text += p.text; else all.push(p); return all; }, []);
};

/** Two versions of one line, with the words that are only in one of them marked. */
export function markWords(before: string, after: string): { left: Piece[]; right: Piece[] } {
  const a = wordsOf(before), b = wordsOf(after);
  if (a.length * b.length > WORD_CELLS) return { left: [{ text: before, on: true }], right: [{ text: after, on: true }] };
  const same: Pair[] = [];
  let from = 0, ae = a.length, be = b.length;
  while (from < ae && from < be && a[from] === b[from]) same.push([from, from++]);
  const tail: Pair[] = [];
  while (ae > from && be > from && a[ae - 1] === b[be - 1]) tail.push([--ae, --be]);
  longest(a, b, from, ae, from, be, same);
  const keepA = new Set<number>(), keepB = new Set<number>();
  for (const [i, j] of [...same, ...tail]) { keepA.add(i); keepB.add(j); }
  return { left: joined(a.map((text, i) => ({ text, on: !keepA.has(i) }))), right: joined(b.map((text, i) => ({ text, on: !keepB.has(i) }))) };
}

/** 0 to 1: how much of two lines is the same words. Two lines under 0.4 are two lines, not one that changed. */
export function likeness(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const count = new Map<string, number>();
  let all = 0, both = 0;
  for (const w of a) if (w.trim()) { count.set(w, (count.get(w) ?? 0) + w.length); all += w.length; }
  for (const w of b) if (w.trim()) { all += w.length; const n = count.get(w) ?? 0; if (n > 0) { both += w.length; count.set(w, n - w.length); } }
  return all ? 2 * both / all : 0;
}
const ALIKE = 0.4;

/** Which lines of one stretch that differs are the same line, changed. */
function pairUp(a: readonly string[][], b: readonly string[][]): Pair[] {
  const n = a.length, m = b.length, out: Pair[] = [];
  if (n * m > PAIR_CELLS) {
    for (let i = 0; i < Math.min(n, m); i++) if (likeness(a[i] ?? [], b[i] ?? []) >= ALIKE) out.push([i, i]);
    return out;
  }
  const w = m + 1, like = new Float64Array(n * m), t = new Float64Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const s = likeness(a[i] ?? [], b[j] ?? []);
    like[i * m + j] = s;
    t[i * w + j] = Math.max(t[(i + 1) * w + j] ?? 0, t[i * w + j + 1] ?? 0, s >= ALIKE ? s + (t[(i + 1) * w + j + 1] ?? 0) : 0);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    const s = like[i * m + j] ?? 0, here = t[i * w + j] ?? 0;
    if (s >= ALIKE && here === s + (t[(i + 1) * w + j + 1] ?? 0)) { out.push([i, j]); i++; j++; }
    else if (here === (t[(i + 1) * w + j] ?? 0)) i++;
    else j++;
  }
  return out;
}

/** Both texts line by line, in order. */
export function compareLines(a: readonly string[], b: readonly string[]): Row[] {
  const rows: Row[] = [];
  let x = 0, y = 0;
  const upTo = (i: number, j: number) => {
    const pairs = x < i && y < j ? pairUp(a.slice(x, i).map(wordsOf), b.slice(y, j).map(wordsOf)) : [];
    const x0 = x, y0 = y;
    for (const [p, q] of [...pairs, [i - x0, j - y0] as Pair]) {
      while (x < x0 + p) rows.push({ kind: "left", a: x + 1, text: a[x++] ?? "" });
      while (y < y0 + q) rows.push({ kind: "right", b: y + 1, text: b[y++] ?? "" });
      if (x < i && y < j) { rows.push({ kind: "changed", a: x + 1, b: y + 1, ...markWords(a[x] ?? "", b[y] ?? "") }); x++; y++; }
    }
  };
  for (const [i, j] of matchLines(a, b)) { upTo(i, j); rows.push({ kind: "same", a: x + 1, b: y + 1, text: a[x] ?? "" }); x++; y++; }
  upTo(a.length, b.length);
  return rows;
}

/** A stretch to draw: rows that differ (with a few equal ones around them), or equal rows put away. */
export type Stretch<T> = { kind: "rows"; from: number; rows: T[] } | { kind: "place"; from: number; rows: T[]; place: number } | { kind: "fold"; from: number; rows: T[] };

/** Differences are numbered places; equal rows further than `around` from one are put away, unless only a few would be. */
export function stretches<T>(rows: readonly T[], same: (row: T) => boolean, around = 3, least = 4): Stretch<T>[] {
  const out: Stretch<T>[] = [];
  let i = 0, place = 0;
  while (i < rows.length) {
    let end = i;
    const row = rows[i];
    const equal = row !== undefined && same(row);
    while (end < rows.length && same(rows[end] as T) === equal) end++;
    if (!equal) out.push({ kind: "place", from: i, rows: rows.slice(i, end), place: ++place });
    else {
      const head = i === 0 ? 0 : around, tail = end === rows.length ? 0 : around;
      if (end - i - head - tail < least) out.push({ kind: "rows", from: i, rows: rows.slice(i, end) });
      else {
        if (head) out.push({ kind: "rows", from: i, rows: rows.slice(i, i + head) });
        out.push({ kind: "fold", from: i + head, rows: rows.slice(i + head, end - tail) });
        if (tail) out.push({ kind: "rows", from: end - tail, rows: rows.slice(end - tail, end) });
      }
    }
    i = end;
  }
  return out;
}

export type Ends = "none" | "\n" | "\r\n" | "\r" | "mixed";
export interface Text { lines: string[]; ends: Ends; /** An invisible mark some programs put first (BOM). */ mark: boolean; /** The last line ends with a line break. */ closed: boolean }

/** A text as lines, with what is not seen on screen kept apart. */
export function readText(source: string): Text {
  const mark = source.startsWith("\uFEFF"), text = mark ? source.slice(1) : source;
  const kinds = new Set<string>();
  for (const m of text.matchAll(/\r\n|\r|\n/g)) kinds.add(m[0]);
  const lines = text.split(/\r\n|\r|\n/), closed = lines.length > 1 && lines.at(-1) === "";
  if (closed || text === "") lines.pop();
  return { lines, ends: kinds.size > 1 ? "mixed" : ([...kinds][0] as Ends | undefined) ?? "none", mark, closed };
}

const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const list = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
const sentence = (words: string) => words ? `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}.` : "";
const endsWord = (ends: Ends) => ends === "\r\n" ? "the Windows way (CRLF)" : ends === "\n" ? "the Mac and Linux way (LF)" : ends === "\r" ? "the old Mac way (CR)" : "in more than one way";

export interface Answer { /** The one line that comes first. */ line: string; /** What it means, in a sentence or two. */ more: string; places: number }

/** What differs between two texts, in words. `left` and `right` are what the files are called here. */
export function answerText(a: Text, b: Text, rows: readonly Row[], left: string, right: string): Answer {
  const unseen: string[] = [], why: string[] = [];
  if (a.ends !== b.ends && a.ends !== "none" && b.ends !== "none") {
    unseen.push("the line endings");
    why.push(`Lines end ${endsWord(a.ends)} in ${left} and ${endsWord(b.ends)} in ${right}. The words are not affected.`);
  }
  if (a.closed !== b.closed && a.lines.length && b.lines.length) { unseen.push("the line break at the very end"); why.push(`Only ${a.closed ? left : right} ends with a line break.`); }
  if (a.mark !== b.mark) { unseen.push("an invisible mark at the start"); why.push(`Only ${a.mark ? left : right} starts with an invisible mark (BOM) that some programs add.`); }
  let places = 0, changed = 0, inLeft = 0, inRight = 0, before = true, spaces = true;
  let runA = "", runB = "";
  const close = () => { if (runA.replace(/\s+/g, "") !== runB.replace(/\s+/g, "")) spaces = false; runA = runB = ""; };
  for (const row of rows) {
    if (row.kind === "same") { if (!before) close(); before = true; continue; }
    if (before) places++;
    before = false;
    if (row.kind === "changed") { changed++; if (spaces) { runA += row.left.map((p) => p.text).join(""); runB += row.right.map((p) => p.text).join(""); } }
    else if (row.kind === "left") { inLeft++; if (spaces) runA += row.text; } else { inRight++; if (spaces) runB += row.text; }
  }
  if (!before) close();
  if (!places) {
    if (!unseen.length) return { line: "The same", more: "Every line is equal.", places };
    return { line: `Only ${list(unseen)} ${unseen.length > 1 || unseen[0] === "the line endings" ? "differ" : "differs"}`, more: why.join(" "), places };
  }
  const parts = [changed ? `${plural(changed, "line")} changed` : "", inLeft ? `${plural(inLeft, "line")} only in ${left}` : "", inRight ? `${plural(inRight, "line")} only in ${right}` : ""].filter(Boolean);
  const also = [sentence(list(parts)), ...why];
  if (!a.lines.length || !b.lines.length) return { line: `${a.lines.length ? right : left} is empty`, more: also.join(" "), places };
  if (spaces) return { line: `Only spaces and blank lines differ, in ${plural(places, "place")}`, more: why.join(" "), places };
  if (!changed && !rows.some((row) => row.kind === "same" && row.text.trim())) return { line: "Nothing is the same in these two", more: also.join(" "), places };
  return { line: `${plural(places, "place")} ${places === 1 ? "differs" : "differ"}`, more: also.join(" "), places };
}

// Tables

export type TableRow =
  | { kind: "same"; cells: string[] }
  | { kind: "changed"; left: string[]; right: string[] }
  | { kind: "left"; cells: string[] }
  | { kind: "right"; cells: string[] };
export interface TableDiff { head: string[]; rows: TableRow[]; /** The column whose values name the rows, when there is one. */ by?: string; /** The same rows stand in another order. */ moved: boolean }

const padded = (row: readonly string[], width: number) => Array.from({ length: width }, (_, i) => row[i] ?? "");
const joinedRow = (row: readonly string[]) => JSON.stringify(row);

/** The same names of columns, in the same order: only then are two tables compared by row. */
export function sameHead(a: readonly string[][], b: readonly string[][]): boolean {
  const names = (rows: readonly string[][]) => (rows[0] ?? []).map((c) => c.replace(/^\uFEFF/, "").trim());
  const x = names(a), y = names(b);
  return x.length > 1 && x.some(Boolean) && x.length === y.length && x.every((c, i) => c === y[i]);
}

/** A column that names each row once in both tables, and has most of its names in both. */
function nameColumn(a: readonly string[][], b: readonly string[][], width: number): number {
  let best = -1, most = 0;
  for (let c = 0; c < width; c++) {
    const x = new Set<string>(), y = new Set<string>();
    if (!a.every((r) => { const v = r[c]?.trim() ?? "", fresh = !!v && !x.has(v); x.add(v); return fresh; })) continue;
    if (!b.every((r) => { const v = r[c]?.trim() ?? "", fresh = !!v && !y.has(v); y.add(v); return fresh; })) continue;
    let both = 0;
    for (const v of x) if (y.has(v)) both++;
    if (both > most) { most = both; best = c; }
  }
  return best >= 0 && most * 2 >= Math.min(a.length, b.length) ? best : -1;
}

/** Two tables with the same heading, row by row and cell by cell. Rows are matched by name where one column names them, else by place. */
export function compareTables(a: readonly string[][], b: readonly string[][]): TableDiff {
  const head = (b[0] ?? []).map((c) => c.replace(/^\uFEFF/, "").trim());
  const some = (rows: readonly string[][]) => rows.slice(1).filter((r) => r.some((c) => c.trim()));
  const width = [...some(a), ...some(b)].reduce((n, r) => Math.max(n, r.length), head.length);
  const left = some(a).map((r) => padded(r, width)), right = some(b).map((r) => padded(r, width));
  const names = padded(head, width), out: TableRow[] = [];
  const both = (x: string[], y: string[]) => out.push(joinedRow(x) === joinedRow(y) ? { kind: "same", cells: y } : { kind: "changed", left: x, right: y });
  const by = nameColumn(left, right, head.length);
  if (by < 0) {
    for (const row of compareLines(left.map(joinedRow), right.map(joinedRow))) {
      if (row.kind === "same" || row.kind === "changed") both(left[row.a - 1] ?? [], right[row.b - 1] ?? []);
      else if (row.kind === "left") out.push({ kind: "left", cells: left[row.a - 1] ?? [] });
      else out.push({ kind: "right", cells: right[row.b - 1] ?? [] });
    }
    return { head: names, rows: out, moved: false };
  }
  const key = (r: string[]) => r[by]?.trim() ?? "", at = new Map(left.map((r, i) => [key(r), i])), kept = new Set(right.map(key));
  let told = 0, last = -1, moved = false;
  const gone = (end: number) => { for (; told < end; told++) { const r = left[told]; if (r && !kept.has(key(r))) out.push({ kind: "left", cells: r }); } };
  for (const row of right) {
    const i = at.get(key(row));
    if (i === undefined) { out.push({ kind: "right", cells: row }); continue; }
    if (i < last) moved = true;
    last = i;
    gone(i);
    both(left[i] ?? [], row);
  }
  gone(left.length);
  return { head: names, rows: out, by: names[by], moved };
}

/** What differs between two tables, in words. */
export function answerTable(diff: TableDiff, left: string, right: string): Answer {
  const n = { changed: 0, left: 0, right: 0, same: 0 };
  let places = 0, before = true;
  for (const row of diff.rows) { n[row.kind]++; if (row.kind !== "same" && before) places++; before = row.kind === "same"; }
  const all = n.changed + n.left + n.right;
  const how = diff.by && (n.changed || n.left || n.right || diff.moved) ? `Rows are matched by “${diff.by}”.` : "";
  const order = diff.moved ? "Some rows stand in another order." : "";
  if (!all) return diff.moved ? { line: "The same rows, in another order", more: how, places } : { line: "The same rows", more: "Every cell is equal.", places };
  const parts = [n.changed ? `${count(n.changed)} changed` : "", n.left ? `${count(n.left)} only in ${left}` : "", n.right ? `${count(n.right)} only in ${right}` : ""].filter(Boolean);
  return { line: `${plural(all, "row")} ${all === 1 ? "differs" : "differ"}`, more: [sentence(list(parts)), order, how].filter(Boolean).join(" "), places };
}

// Files

export interface Side { path: string; name: string; size: number; mtime: number }

/** What tells the two apart on screen: their names, or their places when the names are the same. */
export function shortNames(a: string, b: string): [string, string] {
  const leaf = (p: string) => p.slice(p.lastIndexOf("/") + 1), folder = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
  if (leaf(a) !== leaf(b)) return [leaf(a), leaf(b)];
  const place = (p: string) => `the file in ${folder(p) ? leaf(folder(p)) : "Workspace"}`;
  return place(a) === place(b) ? [a, b] : [place(a), place(b)];
}

/** "Newer, by 3 days", "Older", or that both were changed at the same time. Times on disk are often a second or two apart after a copy. */
export function ageWords(mine: number, other: number): string {
  if (!mine || !other) return "";
  const gap = Math.round((mine - other) / 1000);
  if (Math.abs(gap) < 3) return "Changed at the same time";
  if (gap < 0) return "Older";
  const units: [number, string][] = [[86_400 * 365, "year"], [86_400 * 30, "month"], [86_400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]];
  const [size, word] = units.find(([s]) => gap >= s) ?? [1, "second"];
  return `Newer, by ${plural(Math.floor(gap / size), word)}`;
}

const DRESSING = /\b(copy|copie|kopie|final|draft|new|old|latest|version|backup|v\d+|rev\d*|edited|updated)\b/g;
const plain = (name: string) => name.toLowerCase().replace(/\.[a-z0-9]{1,8}$/, "").replace(/[_\-.()[\]]+/g, " ").replace(DRESSING, " ").replace(/\d+/g, " ").replace(/\s+/g, " ").trim();
const twos = (s: string) => { const out = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); out.set(k, (out.get(k) ?? 0) + 1); } return out; };
/** How alike two file names are, with "copy", "final", "v2" and dates left out. A file of the same kind counts for a little. */
export function nameLikeness(a: string, b: string): number {
  const kind = (s: string) => /\.([^.]+)$/.exec(s)?.[1]?.toLowerCase() ?? "";
  const x = plain(a) || a.toLowerCase(), y = plain(b) || b.toLowerCase(), p = twos(x), q = twos(y);
  let both = 0;
  for (const [k, n] of p) both += Math.min(n, q.get(k) ?? 0);
  const all = Math.max(1, x.length - 1) + Math.max(1, y.length - 1);
  return (x === y ? 1 : 2 * both / all) + (kind(a) === kind(b) ? 0.25 : 0);
}
