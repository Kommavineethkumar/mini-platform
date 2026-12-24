// Copy a table as cells (Labs, `labsCopyTable`): finds the tables on a page from where its words stand, and writes them as cells.
// Ruled or not makes no difference, because only the words are looked at. A table is several rows whose words leave the same
// upright gaps free; everything else that can look like that (columns of prose, contents pages, lists, forms) is refused, as a
// false table costs more than a missed one. Pure: no DOM, no SDK. The PDF side is tableReader.ts.

/** Words as they stand on the page: points from its left and top, `y` the line they stand on. */
export interface Piece { x0: number; x1: number; y: number; h: number; text: string; bold?: boolean; mono?: boolean; rtl?: boolean }
/** A box on the page, 0 to 1 from its left and top. */
export interface TableBox { x: number; y: number; w: number; h: number }
export interface FoundTable {
  box: TableBox;
  /** Every row has the same number of cells; an empty cell is "". */
  rows: string[][];
  /** Where each cell's words stand, in the shape of `rows`; null for an empty cell (tablemath/ draws over them). */
  spots: (TableBox | null)[][];
  /** The first row reads as column names. */
  header: boolean;
  /** The columns are a best guess. */
  unsure: boolean;
}

interface Chunk { x0: number; x1: number; y: number; h: number; text: string; bold: boolean; mono: boolean; rtl: boolean }
interface Line { y: number; h: number; chunks: Chunk[] }
type Range = readonly [number, number];

/** Multiples of the text's height: a gap that starts a new chunk, one wide enough to part two cells, and the least gutter. */
const CHUNK_GAP = 0.5, CELL_GAP = 1, GUTTER = 0.8, CLEAR_GUTTER = 1.1;
const MAX_LINES = 150, MAX_COLUMNS = 30;
/** What one page may cost. A drawing or a page of dots can hold tens of thousands of words, and looking at every line of it
 *  would stop the window: past `MAX_PIECES` words nothing is looked for, and past `MAX_WORK` (chunks held against columns, about
 *  a second of it) what was found by then is all. */
const MAX_PIECES = 40_000, MAX_WORK = 2_000_000;
interface Work { left: number }

const median = (v: readonly number[]): number => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;
const share = <T,>(list: readonly T[], test: (t: T) => boolean): number => (list.length ? list.filter(test).length / list.length : 0);

// ---------------------------------------------------------------- words into lines of chunks

/** A run set with several spaces in it is several cells in a fixed-width table: cut there, each part placed by its characters. */
function cut(p: Piece): Piece[] {
  if (!/\S\s{3,}\S/.test(p.text)) return [p];
  const per = (p.x1 - p.x0) / p.text.length;
  return [...p.text.matchAll(/\S+(?:\s{1,2}\S+)*/g)].map((m) => ({ ...p, text: m[0], x0: p.x0 + m.index * per, x1: p.x0 + (m.index + m[0].length) * per }));
}

export function linesOf(pieces: readonly Piece[]): Line[] {
  const real = pieces.filter((p) => p.text.trim() && p.h > 0 && [p.x0, p.x1, p.y].every(Number.isFinite)).flatMap(cut).sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows: Piece[][] = [];
  let at = 0, tall = 0;
  for (const p of real) {
    const row = rows.at(-1);
    if (row && Math.abs(p.y - at) <= 0.45 * Math.max(p.h, tall)) {
      row.push(p);
      if (p.h > tall) { tall = p.h; at = p.y; } // a raised note mark came first: the line is where its words stand
    } else { rows.push([p]); at = p.y; tall = p.h; }
  }
  return rows.map((row) => {
    const h = Math.max(...row.map((p) => p.h)), y = (row.find((p) => p.h === h) as Piece).y, chunks: Chunk[] = [];
    let weight = 0;
    for (const p of row.sort((a, b) => a.x0 - b.x0)) {
      const last = chunks.at(-1), text = p.text.replace(/\s+/g, " "), n = text.length;
      if (!last || p.x0 - last.x1 > CHUNK_GAP * h) {
        chunks.push({ x0: p.x0, x1: p.x1, y, h, text, bold: !!p.bold, mono: !!p.mono, rtl: !!p.rtl });
        weight = n;
        continue;
      }
      // A raised or lowered mark is kept apart from the number it stands by, or 1,234 with note 1 would read 1,2341.
      const mark = p.h < 0.8 * last.h && Math.abs(p.y - last.y) > 0.12 * h, space = p.x0 - last.x1 > 0.18 * h || mark ? " " : "";
      last.text = `${last.text}${space}${text}`;
      last.x1 = Math.max(last.x1, p.x1);
      if (n > weight) { last.bold = !!p.bold; last.mono = !!p.mono; }
      weight = Math.max(weight, n);
    }
    for (const c of chunks) c.text = c.text.replace(/\s+/g, " ").trim();
    return { y, h, chunks };
  });
}

// ---------------------------------------------------------------- the columns several lines share

const wide = (l: Line): boolean => l.chunks.some((c, i) => i > 0 && c.x0 - (l.chunks[i - 1] as Chunk).x1 >= CELL_GAP * l.h);
/** Where the lines' words stand, side to side: `columns`, and the same with one more line. What is closer than `least` joins. */
function withLine(columns: readonly Range[], l: Line, least: number): Range[] {
  let out: Range[] = [...columns];
  for (const { x0, x1 } of l.chunks) {
    const near = out.filter(([a, b]) => a - x1 < least && x0 - b < least);
    out = out.filter((c) => !near.includes(c));
    out.push([Math.min(x0, ...near.map((c) => c[0])), Math.max(x1, ...near.map((c) => c[1]))]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}
const inside = (c: Chunk, [a, b]: Range): boolean => c.x0 < b && c.x1 > a;
/** The columns a chunk lies over. */
const over = (c: Chunk, columns: readonly Range[]): number[] => columns.flatMap(([a, b], i) => (Math.min(b, c.x1) - Math.max(a, c.x0) > 0.05 * (c.x1 - c.x0) ? [i] : []));
/** The column a chunk belongs to: the first it lies over, or else the one nearest to it, so no words are ever left out. */
function columnOf(c: Chunk, columns: readonly Range[]): number {
  const [first] = over(c, columns);
  if (first !== undefined) return first;
  const away = columns.map(([a, b]) => Math.max(a - c.x1, c.x0 - b));
  return away.indexOf(Math.min(...away));
}

/** Whether one of `columns` runs over two or more of `under`: together, those would be read as one cell. */
const hides = (columns: readonly Range[], under: readonly Range[]): boolean => columns.some(([a, b]) => under.filter((u) => u[0] < b && u[1] > a).length > 1);

interface Candidate { lines: Line[]; columns: Range[]; gutter: number; crossed: Set<Line> }
/** The longest run of lines from `start` that keeps the same columns. */
function grow(lines: readonly Line[], start: number, work: Work): Candidate | null {
  const first = lines[start];
  if (!first || !wide(first)) return null;
  const run = [first], crossed = new Set<Line>(), gaps: number[] = [], least = GUTTER * first.h;
  let columns = withLine([], first, least), kept = 1, single = 0;
  if (columns.length < 2) return null;
  for (let j = start + 1; j < lines.length && run.length < MAX_LINES; j++) {
    const l = lines[j] as Line, prev = lines[j - 1] as Line, gap = l.y - prev.y, h = Math.max(l.h, prev.h);
    if (gap > Math.max(3 * h, gaps.length > 1 ? 1.9 * median(gaps) : 3 * h) || gap > 6 * h) break;
    work.left -= l.chunks.length * columns.length;
    if (work.left < 0) return null;
    const only = l.chunks.length === 1 ? l.chunks[0] as Chunk : null;
    let next = withLine(columns, l, least);
    // Columns once shown may come closer in one row than it took to find them.
    if (kept >= 2 && next.length < columns.length) { const tight = withLine(columns, l, 0.3 * l.h); if (tight.length === columns.length) next = tight; }
    if (only) {
      // One cell alone: a long cell going on, in any column but the first; or a name for the rows under it. Running text ends the table.
      const [a] = columns[0] as Range, [, b] = columns.at(-1) as Range, label = inside(only, columns[0] as Range) || only.x0 < a;
      if ((label && words(only.text) >= 8 && only.x1 - only.x0 > 0.55 * (b - a)) || ++single > (label ? 2 : 10) || (kept >= 3 && next.length > columns.length)) break;
    } else {
      single = 0;
      // Cells that stand mostly where no column is are another table's.
      if (kept >= 3 && share(l.chunks, (k) => columns.some((c) => inside(k, c))) <= 0.5) break;
    }
    if (next.length < 2 || (kept >= 3 && next.length < columns.length)) {
      // One long label may run over an empty cell beside it in a table that has shown its columns.
      if (kept < 5 || l.chunks.length > 2 || crossed.size + 1 > kept / 6) break;
      crossed.add(l);
    } else { columns = next; kept++; }
    run.push(l);
    gaps.push(gap);
  }
  const gutter = Math.min(...columns.slice(1).map((c, i) => c[0] - (columns[i] as Range)[1])) / first.h;
  return kept >= 3 ? { lines: run, columns, gutter, crossed } : null;
}

/** Which lines carry on the row above them. Told by the space between lines: where some lines stand closer than others and no
 *  two lines so joined hold a value for the same cell, close lines are one row, wherever in it the short cells stand. */
function carried(lines: readonly Line[], columns: readonly Range[], crossed: ReadonlySet<Line>): boolean[] {
  const h = median(lines.map((l) => l.h)), gaps = lines.map((l, i) => (i ? l.y - (lines[i - 1] as Line).y : 0));
  const cols = lines.map((l) => new Set(l.chunks.flatMap((k) => over(k, columns)[0] ?? [])));
  const close = Math.min(...gaps.slice(1)), near = gaps.map((g, i) => i > 0 && g <= 1.2 * close && g <= 1.6 * h && !crossed.has(lines[i] as Line));
  if (near.some(Boolean) && near.filter((n) => !n).length >= 3) {
    let taken = new Set<number>(), clash = false;
    lines.forEach((l, i) => {
      if (!near[i]) taken = new Set();
      const mine = l.chunks.flatMap((k) => (valueLike(k.text) ? over(k, columns)[0] ?? [] : []));
      if ((cols[i] as Set<number>).size >= columns.length) mine.push(-1);
      if (mine.some((c) => taken.has(c))) clash = true;
      for (const c of mine) taken.add(c);
    });
    if (!clash) return near;
  }
  // Rows set as close as their own lines: only words that plainly go on from the label above.
  return lines.map((l, i) => {
    const only = i > 0 && l.chunks.length === 1 && !crossed.has(l) ? l.chunks[0] as Chunk : null;
    return !!only && (gaps[i] as number) <= 1.6 * h && over(only, columns)[0] === 0 && /^\p{Ll}/u.test(only.text) && !!cols[i - 1]?.has(0);
  });
}

// ---------------------------------------------------------------- what is, and is not, a table

const DASH = /^[-–—−]+$/;
/** A number, an amount, a percentage, a date or a short code with digits; or a mark that stands for one. */
export function valueLike(t: string): boolean {
  if (DASH.test(t) || /^(?:n\/?a|nil|yes|no|[✓✔✗✘x×])$/i.test(t)) return true;
  if (t.length > 24 || !/\d/.test(t)) return false;
  return (t.match(/[\d.,%()/:+\-–−$€£¥₹\s]/g) ?? []).length / t.length >= 0.5;
}
const MARKER = /^(?:[•▪◦‣·*\-–—]|\(?(?:\d{1,3}|[a-z]|[ivxlc]{1,5})[.)]|\d{1,3}(?:\.\d{1,3})*\.?|\[\d{1,3}\]|(?:section|article|clause|chapter|part)\s+\w{1,5}[.:]?)$/i;
/** A column of list markers or clause numbers. Whole numbers count only while they count up by one. */
const isMarks = (cells: readonly string[]): boolean => share(cells, (t) => MARKER.test(t)) >= 0.7
  && !(cells.every((t) => /^\d+$/.test(t)) && cells.some((t, i) => i > 0 && Number(t) !== Number(cells[i - 1]) + 1));
/** A number or amount with at most a unit after it, or a date: what a table of only two columns must be about. */
const MEASURE = /^[(+\-−–]?\s?(?:[$€£¥₹]|[A-Z]{3}\s)?\s?\d[\d.,:/\s'’\-–]*\)?\s?(?:%|\S{1,9})?(?:,?\s\d{2,4})?$/;
const LEADERS = /\.{4,}|(?:\s\.){3,}|…{2,}|_{4,}/;
const YEAR = /^(?:FY\s?)?(?:19|20)\d\d(?:\s?[-/–]\s?\d{2,4})?[A-Z]?$/i;
/** Marks set apart from their number: they belong to the cell after, or before. */
const BEFORE = /^(?:[$€£¥₹]|[A-Z]{1,2}\$|USD|EUR|GBP|INR|\()+$/, AFTER = /^(?:[)%*†‡]|pts?|bps)+$/;

const glue = (a: string, b: string, space: string) => (a && b ? a + space + b : a || b);
/** A cell carried on from the line above: a word broken by a hyphen closes up, anything else gets a space. */
const carry = (a: string, b: string) => (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a + b : glue(a, b, " "));

/** The table a run of lines makes, or null when it is more likely something else. `plain`: no column may be running text. */
function judge(c: Candidate, lead: Line | null, page: { width: number; height: number }, plain: boolean, mirror: boolean): FoundTable | null {
  const { columns, crossed } = c;
  let n = columns.length;
  if (n < 2 || n > MAX_COLUMNS) return null;
  const h = median(c.lines.map((l) => l.h));
  let lines = c.lines, joined = carried(lines, columns, crossed);
  // What follows a table is not its last row: single cells at the end stay only where they carry a row on.
  while (lines.length > 3 && lines.at(-1)?.chunks.length === 1 && !joined[lines.length - 1]) { lines = lines.slice(0, -1); joined = carried(lines, columns, crossed); }

  const made: { cells: string[]; at: Chunk[][]; chunks: Chunk[] }[] = [];
  const perLine: (Chunk[] | undefined)[][] = [];
  lines.forEach((l, i) => {
    const cells: string[] = Array.from({ length: n }, () => ""), at: (Chunk[] | undefined)[] = [];
    for (const k of l.chunks) {
      const col = columnOf(k, columns);
      cells[col] = glue(cells[col] as string, k.text, " ");
      at[col] = [...(at[col] ?? []), k];
    }
    perLine.push(at);
    const last = made.at(-1);
    if (last && joined[i]) { last.cells = last.cells.map((t, k) => carry(t, cells[k] as string)); last.at = last.at.map((c, k) => [...c, ...at[k] ?? []]); last.chunks.push(...l.chunks); }
    else made.push({ cells, at: cells.map((_, k) => at[k] ?? []), chunks: [...l.chunks] });
  });
  let rows = made.map((r) => r.cells), stood = made.map((r) => r.at);
  // Words that stand well apart in one cell, line after line, may be two columns that a long cell over both has joined.
  const parted = perLine.filter((at) => at.some((cs) => cs?.some((k, i) => { const p = cs[i - 1]; return !!p && k.x0 - p.x1 >= CELL_GAP * h && ![p.text, k.text].some((t) => BEFORE.test(t) || AFTER.test(t)); }))).length;

  // "$" and "%" in columns of their own go back to their numbers.
  for (let k = n - 1; k >= 0; k--) {
    const mine = rows.map((r) => r[k] as string).filter(Boolean);
    const only = (re: RegExp) => mine.length > 0 && mine.every((t) => re.test(t));
    const to = only(BEFORE) && k + 1 < n ? k + 1 : only(AFTER) ? k - 1 : -1;
    if (to < 0) continue;
    rows = rows.map((r) => { const out = [...r]; out[to] = to > k ? glue(r[k] as string, r[to] as string, "") : glue(r[to] as string, r[k] as string, ""); out.splice(k, 1); return out; });
    stood = stood.map((r) => { const out = [...r]; out[to] = [...r[to] ?? [], ...r[k] ?? []]; out.splice(k, 1); return out; });
    for (const at of perLine) { const [gone] = at.splice(k, 1); const t = Math.min(k, to); if (gone) at[t] = [...(at[t] ?? []), ...gone]; }
    n--;
  }
  const sizes = rows.map((r) => r.filter(Boolean).length);
  if (n < 2 || rows.length < 3 || sizes.filter((s) => s >= 2).length < Math.max(3, 0.6 * rows.length)) return null;
  const fill = sizes.reduce((a, b) => a + b, 0) / (rows.length * n);
  if (fill < 0.5) return null;

  const column = (k: number, from = 0) => rows.slice(from).map((r) => r[k] as string).filter(Boolean);
  const [headBold = false, ...restBold] = made.map((r) => share(r.chunks, (k) => k.bold) >= 0.75), boldHead = headBold && share(restBold, Boolean) < 0.5 && (sizes[0] ?? 0) >= 2;
  const values = Array.from({ length: n }, (_, k) => share(column(k, 1), valueLike) >= 0.6), counted = values.filter(Boolean).length;
  const top = rows[0] as string[], years = top.filter((t) => YEAR.test(t)).length >= 2 && share(rows.slice(1), (r) => r.filter((t) => YEAR.test(t)).length >= 2) < 0.3;
  const named = top.some((t, k) => values[k] && t && !valueLike(t)) && !top.some((t, k) => values[k] && t && (valueLike(t) || (t.match(/\d/g) ?? []).length > 1));
  const header = boldHead || years || named;
  const body = header ? 1 : 0;

  // Columns of running text: long lines, or lines that fill their column from side to side.
  const prose = Array.from({ length: n }, (_, k) => {
    const mine = perLine.flatMap((at) => { const cs = at[k]; return cs ? [{ words: words(cs.map((x) => x.text).join(" ")), w: Math.max(...cs.map((x) => x.x1)) - Math.min(...cs.map((x) => x.x0)) }] : []; });
    const most = Math.max(...mine.map((m) => m.w)), many = median(mine.map((m) => m.words));
    return many >= 7 || (many >= 4 && mine.length >= 4 && share(mine, (m) => m.w >= 0.8 * most) >= 0.6);
  });
  const long = prose.filter(Boolean).length;
  if (long >= 2 || (plain && long > 0)) return null;
  if (share(lines, (l) => l.chunks.some((k) => LEADERS.test(k.text))) >= 0.3) return null;
  // Numbered or bulleted text, and a contents page: what is left beside the markers is one column, or titles and page numbers.
  let marks = 0;
  while (marks < n && isMarks(column(marks, body))) marks++;
  const rest = n - marks;
  if (rest < 2 && (long > 0 || !values[n - 1])) return null;
  const last = column(n - 1, body), rising = last.length >= 3 && last.every((t, i) => /^(?:\d{1,4}|[ivxlc]{1,7})$/i.test(t) && (i === 0 || !/^\d+$/.test(t) || Number(t) >= Number(last[i - 1]) || !/^\d+$/.test(last[i - 1] as string)));
  if (rest === 2 && rising && !values[n - 2] && (!header || /^(?:pages?|p\.|no\.?)$/i.test(top[n - 1] ?? ""))) return null;
  // Numbered equations, and an index: words with the pages they are on.
  if (n === 2 && share(column(1), (t) => /^[([]\d+(?:\.\d+)*[a-z]?[)\]]$/.test(t)) >= 0.7) return null;
  if (share(rows.flat().filter(Boolean), (t) => t.length <= 200 && /\p{L}.*[,\s]\s?\d{1,4}(?:[-–,\s]+\d{1,4})*$/u.test(t)) >= 0.6) return null;
  if (n === 2 && counted > 0 && !boldHead && share(column(values[1] ? 1 : 0, body), (t) => DASH.test(t) || MEASURE.test(t) || /^(?:yes|no|n\/?a)$/i.test(t)) < 0.6) return null;
  // Forms: a label with a colon, and what was filled in.
  if (Array.from({ length: n }, (_, k) => share(column(k), (t) => /[:：]$/.test(t)) >= 0.5).filter(Boolean).length >= n / 2) return null;
  // Only words: blocks set side by side (addresses, names) look the same, so it needs more to go by.
  if (counted === 0) {
    if (share(lines.flatMap((l) => l.chunks), (k) => k.mono) > 0.5) return null;
    if (!boldHead && (n < 3 || rows.length < 5 || long > 0)) return null;
  }

  // Cells of a column stand in line at the left, the right or the middle.
  const uneven = Array.from({ length: n }, (_, k) => {
    const mine = perLine.slice(body).flatMap((at) => { const cs = at[k]; return cs ? [[Math.min(...cs.map((x) => x.x0)), Math.max(...cs.map((x) => x.x1))] as Range] : []; });
    if (mine.length < 3) return false;
    const even = (v: number[]) => { const m = median(v); return share(v, (x) => Math.abs(x - m) <= 0.6 * h); };
    return Math.max(even(mine.map((r) => r[0])), even(mine.map((r) => r[1])), even(mine.map((r) => (r[0] + r[1]) / 2))) < 0.6;
  }).filter(Boolean).length;
  if (uneven > n / 2 || (uneven === n / 2 && counted === 0)) return null;

  const sparse = Array.from({ length: n }, (_, k) => column(k).length).some((k) => k < 2);
  if (sparse && n === 2) return null;
  let unsure = parted >= 2 || c.gutter < CLEAR_GUTTER || crossed.size > 0 || uneven > 0 || sparse || fill < 0.65 || (counted === 0 && !boldHead);
  let named2 = header;
  if (lead && !marks) {
    // Names set over several columns: each goes to the first column it stands over.
    const cells: string[] = Array.from({ length: columns.length }, () => ""), at: Chunk[][] = cells.map(() => []);
    for (const k of lead.chunks) { const col = columnOf(k, columns); cells[col] = glue(cells[col] as string, k.text, " "); at[col]?.push(k); }
    if (columns.length === n && cells.some(Boolean)) { rows = [cells, ...rows]; stood = [at, ...stood]; lines = [lead, ...lines]; named2 = true; unsure = true; }
  }
  const x0 = Math.min(...lines.flatMap((l) => l.chunks.map((k) => k.x0))), x1 = Math.max(...lines.flatMap((l) => l.chunks.map((k) => k.x1)));
  const y0 = (lines[0] as Line).y - (lines[0] as Line).h, y1 = (lines.at(-1) as Line).y + 0.3 * h;
  // A table read from the right on a page that is not.
  const lettered = lines.flatMap((l) => l.chunks.filter((k) => /\p{L}/u.test(k.text)));
  if (!mirror && share(lettered, (k) => k.rtl) > 0.5) { rows = rows.map((r) => [...r].reverse()); stood = stood.map((r) => [...r].reverse()); }
  const unit = (v: number) => Math.min(1, Math.max(0, v));
  const onPage = (a: number, b: number, c: number, d: number): TableBox => { const x = unit(a / page.width), y = unit(b / page.height); return { x, y, w: unit(c / page.width) - x, h: unit(d / page.height) - y }; };
  const box = onPage(x0, y0, x1, y1);
  const spots = stood.map((r) => r.map((cs) => (cs.length ? onPage(Math.min(...cs.map((c) => c.x0)), Math.min(...cs.map((c) => c.y - c.h)), Math.max(...cs.map((c) => c.x1)), Math.max(...cs.map((c) => c.y + 0.3 * c.h))) : null)));
  return box.w > 0 && box.h > 0 ? { box, rows, spots, header: named2, unsure } : null;
}

function search(lines: readonly Line[], page: { width: number; height: number }, plain: boolean, mirror: boolean, work: Work, ok: (used: readonly Line[]) => boolean = () => true): { table: FoundTable; used: Line[] }[] {
  const out: { table: FoundTable; used: Line[] }[] = [];
  const grown = new Map<number, Candidate | null>();
  const runFrom = (i: number) => { const known = grown.get(i); if (known !== undefined) return known; const c = grow(lines, i, work); grown.set(i, c); return c; };
  let free = 0;
  for (let i = 0; i < lines.length; i++) {
    let c = runFrom(i), from = i;
    if (!c) continue;
    // A first line that hides columns the lines under it share stands over them: names set across several columns.
    const under = runFrom(i + 1);
    if (under && (under.columns.length > c.columns.length || hides(c.columns, under.columns)) && under.lines.length >= c.lines.length - 1) { c = under; from = i + 1; }
    // Column names set closer together than cells usually are.
    const names = from > free ? lines[from - 1] : undefined, top = c.lines[0] as Line;
    if (names && names.chunks.length > 1 && top.y - names.y <= 2.2 * top.h) {
      const columns = withLine(c.columns, names, 0.3 * names.h);
      if (columns.length === c.columns.length && !hides(columns, c.columns)) { c = { ...c, lines: [names, ...c.lines], columns }; from--; }
    }
    const above = from > free ? lines[from - 1] : undefined, first = c.lines[0] as Line;
    const lead = above && above.chunks.length > 1 && above.chunks.every((k) => words(k.text) <= 6) && first.y - above.y <= 2.2 * first.h ? above : null;
    const table = judge(c, lead, page, plain, mirror) ?? (lead ? judge(c, null, page, plain, mirror) : null);
    if (!table || !ok(c.lines)) continue;
    out.push({ table, used: c.lines });
    free = from + c.lines.length;
    i = free - 1;
  }
  return out;
}

/** Where a page set in two columns of text parts, or null. */
function foldOf(lines: readonly Line[], width: number): number | null {
  const text = lines.flatMap((l) => l.chunks.filter((c) => words(c.text) >= 5 && c.x1 - c.x0 > 0.2 * width));
  for (let r = 0.5, k = 0; k < 13; k++, r = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.025) {
    const x = r * width, left = text.filter((c) => c.x1 < x).length, right = text.filter((c) => c.x0 > x).length;
    if (left >= 8 && right >= 8 && left + right >= 0.8 * text.length) return x;
  }
  return null;
}

/** The tables on one page, top to bottom. */
export function tablesOnPage(pieces: readonly Piece[], page: { width: number; height: number }): FoundTable[] {
  if (!(page.width > 0) || !(page.height > 0) || pieces.length > MAX_PIECES) return [];
  // A page read from the right is looked at in a mirror, so its first column comes first.
  const letters = (p: Piece) => (/\p{L}/u.test(p.text) ? p.text.length : 0), mirror = pieces.reduce((n, p) => n + (p.rtl ? 1 : -1) * letters(p), 0) > 0;
  const lines = linesOf(mirror ? pieces.map((p) => ({ ...p, x0: page.width - p.x1, x1: page.width - p.x0 })) : pieces);
  const work: Work = { left: MAX_WORK };
  const fold = foldOf(lines, page.width), found = search(lines, page, fold !== null, mirror, work);
  if (fold !== null) {
    // Each side of a page in two columns on its own, where the other side holds running text or nothing.
    const used = new Set(found.flatMap((f) => f.used)), free = lines.filter((l) => !used.has(l));
    for (const side of [0, 1]) {
      const other = new Map<Line, Chunk[]>(), half = free.flatMap((l) => {
        const mine = l.chunks.filter((c) => (c.x0 + c.x1) / 2 < fold === (side === 0));
        const mineLine = { ...l, chunks: mine };
        other.set(mineLine, l.chunks.filter((c) => !mine.includes(c)));
        return mine.length ? [mineLine] : [];
      });
      found.push(...search(half, page, false, mirror, work, (run) => { const beside = run.flatMap((l) => { const o = other.get(l) ?? []; return o.length ? [o] : []; }); return share(beside, (o) => words(o.map((k) => k.text).join(" ")) < 3) <= 0.4; }));
    }
  }
  const flip = (b: TableBox): TableBox => ({ ...b, x: 1 - b.x - b.w });
  return found.map(({ table: t }) => (mirror ? { ...t, box: flip(t.box), spots: t.spots.map((r) => r.map((b) => b && flip(b))) } : t)).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

/** `box` on a page the person has turned. */
export function turnBox({ x, y, w, h }: TableBox, turn: number): TableBox {
  switch (((turn % 360) + 360) % 360) {
    case 90: return { x: 1 - y - h, y: x, w: h, h: w };
    case 180: return { x: 1 - x - w, y: 1 - y - h, w, h };
    case 270: return { x: y, y: 1 - x - w, w: h, h: w };
    default: return { x, y, w, h };
  }
}

/** The table on this page that the reading view shows as `rows`, or null: most of its words are in it. */
export function tableLike<T extends { rows: readonly (readonly string[])[] }>(rows: readonly (readonly string[])[], tables: readonly T[]): T | null {
  const bag = (r: readonly (readonly string[])[]) => r.flat().join(" ").split(/\s+/).filter(Boolean);
  const want = bag(rows);
  let best: T | null = null, most = 0.8;
  for (const t of tables) {
    const have = new Map<string, number>();
    for (const w of bag(t.rows)) have.set(w, (have.get(w) ?? 0) + 1);
    const hit = share(want, (w) => { const k = have.get(w) ?? 0; if (k) have.set(w, k - 1); return k > 0; });
    if (hit >= most) { best = t; most = hit; }
  }
  return best;
}

// ---------------------------------------------------------------- taking it elsewhere

/** A cell on one line that a spreadsheet takes as what it says, never as a formula. A plain signed number stays as it is. */
export function safeCell(t: string): string {
  const one = t.replace(/[\t\r\n]+/g, " ").trim();
  return /^[=@＝＠]/.test(one) || (/^[+\-＋－]/.test(one) && !/^[+-]?\s?[$€£¥₹]?\s?\d[\d\s.,']*(?:e[+-]?\d+)?\s?%?$/i.test(one) && !DASH.test(one)) ? `'${one}` : one;
}
export const toText = (rows: readonly (readonly string[])[]): string => rows.map((r) => r.map(safeCell).join("\t")).join("\n");
/** With a mark at the front that tells a spreadsheet the words are UTF-8. */
export const toCsv = (rows: readonly (readonly string[])[]): string =>
  `\uFEFF${rows.map((r) => r.map((c) => { const t = safeCell(c); return /[",;]|^\s|\s$/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; }).join(",")).join("\r\n")}\r\n`;
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export function toHtml(rows: readonly (readonly string[])[], header: boolean): string {
  const row = (r: readonly string[], tag: "th" | "td") => `<tr>${r.map((c) => `<${tag}>${safeCell(c).replace(/[&<>"]/g, (x) => ESC[x] as string)}</${tag}>`).join("")}</tr>`;
  const [head, ...rest] = rows;
  return `<table>${header && head ? `<thead>${row(head, "th")}</thead>` : ""}<tbody>${(header ? rest : rows).map((r) => row(r, "td")).join("")}</tbody></table>`;
}
