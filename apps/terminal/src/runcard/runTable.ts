// The table in what a command printed, or null when there is none that is certain. Pure: no DOM, no SDK, no xterm.
//
// It reads what programs really print: JSON, tables drawn with rules (psql, mysql, Markdown), CSV and TSV, and columns that only
// line up (docker ps, ps aux, df). A wrong table is worse than none, so every reader asks for proof that the lines belong together
// and says null when it is missing: prose, logs, code and test results also hold words with gaps between them. Of several tables in
// one output the largest is the one. Nothing here covers secrets: that is done cell by cell on what comes out (tableFile.ts).

export type TableKind = "json" | "ruled" | "separated" | "columns" | "files";
export interface RunTable {
  headers: string[];
  rows: string[][];
  kind: TableKind;
  /** The first and the last line it was read from. */
  from: number;
  to: number;
}

const MAX_COLS = 100;
const LINE_LIMIT = 20_000;

/** `cut`: the output's first lines are gone, so what is now its first line may be any row and not the headings. */
export function readTable(lines: readonly string[], cut = false): RunTable | null {
  // A change to a table is not a table.
  if (lines.some((l) => /^(?:diff --git |@@ -\d)/.test(l))) return null;
  const found: RunTable[] = [], taken = new Uint8Array(lines.length);
  for (const read of [readJson, readRuled, readSeparated, readFiles, readColumns]) {
    for (const t of read(lines, taken, cut)) {
      if (t.headers.length > MAX_COLS) continue;
      taken.fill(1, t.from, t.to + 1);
      found.push(named(t));
    }
  }
  const size = (t: RunTable) => t.headers.length * t.rows.length;
  return found.reduce<RunTable | null>((best, t) => (!best || size(t) > size(best) ? t : best), null);
}

type Reader = (lines: readonly string[], taken: Uint8Array, cut: boolean) => RunTable[];
const named = (t: RunTable): RunTable => ({ ...t, headers: t.headers.map((h, i) => h || `Column ${i + 1}`) });

/** A number, a size, a version, a date or a time: what a column of facts holds, and a heading does not start with. */
const FACT = /^[-+~<>]?[$€£]?\.?\d/;
const HAS_FACT = /(?:^|\s)[-+~<>]?[$€£]?\.?\d/;
const share = (cells: readonly string[], ok: (s: string) => boolean): number => {
  const full = cells.filter(Boolean);
  return full.length ? full.filter(ok).length / full.length : 0;
};
const isFacts = (cells: readonly string[]): boolean => share(cells, (s) => FACT.test(s)) >= 0.8;
/** Words that lead a log line or a test result, never a column. */
const NOT_HEADINGS = /^(?:info|warn|warning|error|debug|trace|fatal|notice|pass|passed|fail|failed|ok|skip|skipped|done|todo|license|licence|readme|changelog|makefile|dockerfile|authors|contributing|select|from|where|insert)$/i;

// ------------------------------------------------------------------ JSON

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const areRecs = (v: unknown): v is Rec[] => Array.isArray(v) && v.length > 0 && v.every(isRec);

function parse(text: string): unknown {
  if (text.length > 5_000_000) return undefined;
  // An id of more digits than a number can hold stays as it was printed.
  const kept = /\d{16}/.test(text) ? text.replace(/"(?:\\.|[^"\\])*"|(?<![\d.eE+-])-?\d{16,}(?![\d.eE])/g, (m) => (m.startsWith('"') ? m : `"${m}"`)) : text;
  try { return JSON.parse(kept); } catch { return undefined; }
}

/** The one list of things in it: itself, or the only one it holds at the top or one level down. */
function listIn(v: unknown): Rec[] | null {
  if (areRecs(v)) return v;
  if (!isRec(v)) return null;
  const top = Object.values(v).filter(areRecs);
  const all = top.length ? top : Object.values(v).filter(isRec).flatMap((x) => Object.values(x).filter(areRecs));
  return all.length === 1 ? all[0] ?? null : null;
}

const jsonCell = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));

function ofRecs(list: Rec[], from: number, to: number): RunTable | null {
  const headers = [...new Set(list.flatMap((r) => Object.keys(r)))];
  if (!headers.length || (headers.length < 2 && list.length < 2)) return null;
  return { headers, rows: list.map((r) => headers.map((h) => (Object.hasOwn(r, h) ? jsonCell(r[h]) : ""))), kind: "json", from, to };
}

const readJson: Reader = (lines) => {
  const out: RunTable[] = [];
  let tries = 200;
  for (let i = 0; i < lines.length && tries > 0; i++) {
    const line = lines[i] ?? "", t = line.trim(), open = t[0];
    if (open !== "[" && open !== "{") continue;
    const one = open === "[" ? "]" : "}";
    if (t.endsWith(one)) {
      tries--;
      const v = parse(t);
      if (v === undefined) continue;
      if (isRec(v)) {
        // One thing on each line.
        const list = [v];
        for (let j = i + 1; j < lines.length; j++) { const next = parse((lines[j] ?? "").trim()); if (!isRec(next)) break; list.push(next); }
        if (list.length > 1) { const table = ofRecs(list, i, i + list.length - 1); if (table) out.push(table); i += list.length - 1; continue; }
      }
      const list = listIn(v), table = list && ofRecs(list, i, i);
      if (table) out.push(table);
      continue;
    }
    if (!/^(?:[[{]|\[\s*\{.*|\{\s*".*)$/.test(t)) continue;
    // Printed over several lines: it closes where a line starts, as far in as this one did.
    tries--;
    const pad = line.slice(0, line.length - line.trimStart().length), ends = t.startsWith("[{") ? "}]" : one;
    let end = i + 1;
    while (end < lines.length && !lines[end]?.startsWith(pad + ends) && !lines[end]?.startsWith(pad + one)) end++;
    if (end >= lines.length) continue;
    const v = parse(lines.slice(i, end + 1).join("\n"));
    if (v === undefined) continue;
    const list = listIn(v), table = list && ofRecs(list, i, end);
    if (table) out.push(table);
    i = end;
  }
  return out;
};

// ------------------------------------------------------------------ what stands in which column

/** A line by its columns on the screen: `s` has one unit for each, so a wide letter takes two and an accent none. */
interface Grid { s: string; cells: string[] | null }

const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}\u231a\u231b\u23e9-\u23ec\u25fd\u25fe\u2614\u2615\u26a1\u26d4\u2705\u274c\u2728\u2b50\u2b55]/u;
const NO_WIDTH = /[\p{M}\p{Cf}]/u;

function grid(line: string): Grid {
  if (/^[ -~]*$/.test(line)) return { s: line, cells: null };
  const cells: string[] = [];
  let s = "";
  for (const c of line) {
    if (c === "\t") { do { cells.push(" "); s += " "; } while (cells.length % 8); continue; }
    if (NO_WIDTH.test(c)) { if (cells.length) cells[cells.length - 1] += c; continue; }
    if (/\s/.test(c)) { cells.push(" "); s += " "; continue; }
    cells.push(c); s += c.length > 1 ? "■" : c;
    if (WIDE.test(c)) { cells.push(""); s += "■"; }
  }
  return { s, cells };
}
const slice = (g: Grid, from: number, to: number): string => (g.cells ? g.cells.slice(from, to).join("") : g.s.slice(from, to)).trim();
const blankAt = (g: Grid, x: number): boolean => { const c = g.s[x]; return c === undefined || c === " "; };

interface Word { from: number; to: number }
function wordsOf(s: string): Word[] {
  const out: Word[] = [];
  for (const m of s.matchAll(/\S+/g)) out.push({ from: m.index, to: m.index + m[0].length });
  return out;
}

// ------------------------------------------------------------------ tables with rules

const BAR = "|│┃║";
const RULE_ONLY = /^[-=+|:\s─━═┄┈╌│┃║┼╪╫╬╇╈╋├┤┝┥┠┨┡┩┢┪┣┫╞╡╟╢╠╣┬┴┯┷┰┸┳┻╤╧╥╨╦╩┌┐└┘┏┓┗┛╒╕╓╖╔╗╘╛╙╜╚╝╭╮╰╯]+$/;
const LINE_CHARS = /^ ?:?[-=─━═┄┈╌]+:? ?$/;
const CROSS = /[^-=─━═┄┈╌:\s]/;

/** Where a rule is crossed by the column lines, or null when this is not the rule of a table. */
function crossings(g: Grid): number[] | null {
  if (!RULE_ONLY.test(g.s) || !/[-=─━═┄┈╌]{3}|:-|-:|- ?\|/.test(g.s)) return null;
  const at = [...g.s].flatMap((c, x) => (CROSS.test(c) ? [x] : []));
  if (!at.length) return null;
  const parts = [-1, ...at].map((x, i) => g.s.slice(x + 1, at[i] ?? g.s.length));
  const first = parts[0] ?? "", last = parts[parts.length - 1] ?? "";
  const inner = parts.filter((_, i) => !((i === 0 && !first.trim()) || (i === parts.length - 1 && !last.trim())));
  return inner.length >= 2 && inner.every((p) => LINE_CHARS.test(p)) ? at : null;
}

const hasBar = (s: string): boolean => /[|│┃║]/.test(s) && !/^\s*[-+][|│]/.test(s);

/** The cells between bars; `\|` is a bar that belongs to the text. */
function barCells(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)[|│┃║]/).map((c) => c.trim().replaceAll("\\|", "|"));
  if (cells[0] === "") cells.shift();
  if (cells[cells.length - 1] === "") cells.pop();
  return cells;
}

const readRuled: Reader = (lines, taken) => {
  const out: RunTable[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (taken[i] || line.length > LINE_LIMIT || !/[-=─━═┄┈╌]{2}|-\s*[|:]/.test(line)) continue;
    const at = crossings(grid(line));
    if (!at) continue;
    // Everything around it that is a rule or has bars.
    let from = i, to = i;
    while (from > 0 && !taken[from - 1] && hasBar(lines[from - 1] ?? "")) from--;
    const sections: { line: number; g: Grid }[][] = [[]];
    for (let j = from; j < lines.length; j++) {
      const text = lines[j] ?? "", g = grid(text);
      if (crossings(g)) sections.push([]);
      else if (hasBar(text) && !taken[j]) sections[sections.length - 1]?.push({ line: j, g });
      else break;
      to = j;
    }
    const full = sections.filter((s) => s.length);
    const table = ofSections(full, at, lines, from, to);
    if (table) out.push(table);
    i = to;
  }
  return out;
};

function ofSections(full: { line: number; g: Grid }[][], at: number[], lines: readonly string[], from: number, to: number): RunTable | null {
  const all = full.flat();
  // Where every line has its bars under the rule's crossings those are the cells, so a bar inside a text stays in it.
  const inside = at.filter((x) => all.some((l) => !blankAt(l.g, x)));
  const drawn = inside.length > 0 && all.every((l) => inside.every((x) => BAR.includes(l.g.s[x] ?? "?")));
  const width = Math.max(0, ...all.map((l) => l.g.s.length));
  const cellsOf = (l: { line: number; g: Grid }): string[] => {
    if (!drawn) return barCells(lines[l.line] ?? "");
    const edges = [-1, ...inside, width];
    const cells = edges.slice(1).map((x, k) => slice(l.g, (edges[k] ?? 0) + 1, x));
    if (inside[0] === Math.min(...all.map((x) => x.g.s.length - x.g.s.trimStart().length))) cells.shift();
    if (all.every((x) => x.g.s.trimEnd().length - 1 === inside[inside.length - 1])) cells.pop();
    return cells;
  };
  const read = full.map((s) => s.map(cellsOf));
  const [head = [], ...body] = read.length > 1 ? read : [read[0]?.slice(0, 1) ?? [], read[0]?.slice(1) ?? []];
  const joined = (rows: string[][]): string[] => (rows[0] ?? []).map((_, k) => rows.map((r) => r[k] ?? "").filter(Boolean).join(" "));
  const headers = joined(head), n = headers.length;
  if (n < 2 || !headers.some(Boolean) || headers.every((h) => FACT.test(h))) return null;
  // A rule under every row: what stands between two of them is one row, however many lines its texts took.
  const each = body.length > 1 && body.every((s) => s.slice(1).every((r) => !r[0]));
  const rows: string[][] = [];
  for (const row of each ? body.map(joined) : body.flat()) {
    if (row.length > n) return null;
    rows.push([...row, ...Array<string>(n - row.length).fill("")]);
  }
  return rows.length ? { headers, rows, kind: "ruled", from, to } : null;
}

// ------------------------------------------------------------------ CSV and TSV

/** The fields of a record, or null when its quotes do not close; `open` says that they may close on a later line. */
function fields(text: string, by: string): { cells: string[]; open: boolean } | null {
  if (!text.includes('"')) return { cells: text.split(by), open: false };
  const cells: string[] = [];
  let at = 0;
  for (;;) {
    if (text[at] === '"') {
      let cell = "", x = at + 1;
      for (;;) {
        const q = text.indexOf('"', x);
        if (q < 0) return { cells, open: true };
        cell += text.slice(x, q);
        if (text[q + 1] === '"') { cell += '"'; x = q + 2; continue; }
        x = q + 1;
        break;
      }
      cells.push(cell);
      if (x >= text.length) return { cells, open: false };
      if (text[x] !== by) return null;
      at = x + 1;
    } else {
      const end = text.indexOf(by, at);
      cells.push(text.slice(at, end < 0 ? undefined : end));
      if (end < 0) return { cells, open: false };
      at = end + 1;
    }
  }
}

const HEAD_CELL = /^[\p{L}_#%][\p{L}\p{N} _.\-/()%#$€£&+°:]{0,59}$/u;
const plainHeads = (cells: readonly string[]): boolean =>
  cells.every((c) => HEAD_CELL.test(c) && !/[.:]$/.test(c) && !NOT_HEADINGS.test(c)) && new Set(cells).size === cells.length;
/** What `go test` prints, with tabs between. */
const RESULT = /^(?:ok|FAIL|PASS|SKIP|\?|---.*)$/;

const readSeparated: Reader = (lines, taken, cut) => {
  const out: RunTable[] = [];
  for (const by of ["\t", ",", ";"]) {
    let i = 0;
    while (i < lines.length) {
      const records: string[][] = [];
      let n = 0, j = i, spaced = 0, short = 0;
      while (j < lines.length) {
        const start = j;
        let text = lines[j] ?? "";
        if (taken[j] || text.length > LINE_LIMIT || !text.includes(by)) break;
        let got = fields(text, by);
        while (got?.open && j + 1 < lines.length && j - start < 20) { text += `\n${lines[++j] ?? ""}`; got = fields(text, by); }
        // A terminal does not keep the tabs at the end of a line, so empty cells there are missing.
        const less = by === "\t" && !!got && got.cells.length > 1 && got.cells.length < n;
        if (!got || got.open || (n && got.cells.length !== n && !less)) { j = start; break; }
        if (less) { short++; got.cells.push(...Array<string>(n - got.cells.length).fill("")); }
        n = got.cells.length;
        spaced += (text.match(by === "," ? /, /g : /; /g) ?? []).length;
        records.push(got.cells.map((c) => c.trim()));
        j++;
      }
      const table = records.length >= 3 && short * 2 < records.length ? ofRecords(records, by, spaced / (records.length * (n - 1)) > 0.5, cut && i === 0) : null;
      if (table) { const t = { ...table, from: i, to: j - 1 }; out.push(t); taken.fill(1, t.from, t.to + 1); }
      i = Math.max(j, i + 1);
    }
  }
  return out;
};

function ofRecords(records: string[][], by: string, spaced: boolean, headGone: boolean): Omit<RunTable, "from" | "to"> | null {
  const [first = [], ...rest] = records, n = first.length;
  if (n < 2 || records.some((r) => !r[0]) || records.some((r) => RESULT.test(r[0] ?? ""))) return null;
  const column = (k: number) => rest.map((r) => r[k] ?? "");
  const facts = first.map((_, k) => isFacts(column(k)));
  const heads = plainHeads(first) && !first.some((c, k) => facts[k] && FACT.test(c));
  const some = facts.filter(Boolean).length;
  if (heads && !headGone) {
    // Two commas on three lines, or commas with spaces after them, are as often a sentence or code.
    if (by !== "\t" && (n < 3 || spaced) && !some) return null;
    if (spaced && n < 3) return null;
    return { headers: first, rows: rest, kind: "separated" };
  }
  // No headings: only numbers can say that these are columns.
  if (!some && !(headGone && by === "\t")) return null;
  // "26,884,576 bytes" is one number.
  if (by === "," && records.every((r) => /(?:^|\D)\d{1,3}(?:,\d{3})+(?!\d)/.test(r.join(",")))) return null;
  if (by !== "\t" && !headGone && (n < 3 || spaced || some * 2 < n || records.some((r) => r.some((c) => !c)))) return null;
  return { headers: first.map(() => ""), rows: records, kind: "separated" };
}

// ------------------------------------------------------------------ ls -l

const FILE = /^([-dlbcpsD][-rwxsStT]{9}[.+@]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+,\s*\d+|[\d.,]+[KMGTPkB]*)\s+([A-Za-z\u00c0-\u024f]{3,5}\.?\s+\d{1,2}\s+(?:\d{1,2}:\d\d|\d{4})|\d{1,2}\.?\s+[A-Za-z\u00c0-\u024f]{3,5}\.?\s+(?:\d{1,2}:\d\d|\d{4})|\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:\s+[-+]\d{4})?)?)\s(.+)$/;

const readFiles: Reader = (lines, taken) => {
  const out: RunTable[] = [];
  for (let i = 0; i < lines.length; i++) {
    const rows: string[][] = [];
    let j = i;
    for (; j < lines.length && !taken[j]; j++) {
      const m = FILE.exec(lines[j] ?? "");
      if (!m) break;
      rows.push(m.slice(1).map((c) => c.trim().replace(/\s+/g, " ")));
      const name = m[7] ?? "", last = rows[rows.length - 1];
      if (last) last[6] = name.trimEnd(); // a name may have two spaces in it
    }
    if (rows.length > 1) out.push({ headers: ["Permissions", "Links", "Owner", "Group", "Size", "Changed", "Name"], rows, kind: "files", from: i, to: j - 1 });
    if (j > i) i = j;
  }
  return out;
};

// ------------------------------------------------------------------ columns that only line up

const HEAD_WORD = /^(?:[%#(]?\p{L}[\p{L}\p{N}/_.()%#:+&-]*|[#%/&]|\d+[KMG]?-blocks)$/u;
const DASHES = /^\s*[-=─━]{2,}(?:\s+[-=─━]+)*\s*$/;
/** Of the lines that could be headings, so many rows are looked at in all. */
const LOOKS = (lines: number): number => 4000 + lines * 4;

interface Gap { from: number; to: number; strong: boolean }

function headWords(g: Grid): Word[] | null {
  if (g.s.length > 1000) return null;
  const words = wordsOf(g.s);
  if (words.length < 2 || words.length > MAX_COLS) return null;
  return words.every((w) => { const t = slice(g, w.from, w.to); return HEAD_WORD.test(t) && !/[.:,]$/.test(t) && !NOT_HEADINGS.test(t); }) ? words : null;
}

const readColumns: Reader = (lines, taken) => {
  const out: RunTable[] = [], grids = new Map<number, Grid>();
  const at = (i: number): Grid | null => {
    if (i >= lines.length || taken[i]) return null;
    const line = lines[i] ?? "";
    if (!line.trim() || line.length > LINE_LIMIT) return null;
    let g = grids.get(i);
    if (!g) { g = grid(line); grids.set(i, g); }
    return g;
  };
  const budget = { left: LOOKS(lines.length) };
  for (let i = 0; i + 1 < lines.length && budget.left > 0; i++) {
    const head = at(i), words = head && headWords(head);
    if (!head || !words) continue;
    const under = at(i + 1), dashes = under && DASHES.test(under.s) ? wordsOf(under.s) : null;
    const first = i + (dashes ? 2 : 1), caps = /\p{Lu}/u.test(head.s) && !/\p{Ll}/u.test(head.s);
    // Headings in small letters need numbers under them (`ls` prints words in columns too).
    if (!dashes && !caps && !HAS_FACT.test(`${at(first)?.s ?? ""} ${at(first + 1)?.s ?? ""}`)) continue;
    // Its first rows already say no to most lines that only look like headings.
    const lined = inGaps(head, words, dashes, first, first + 12, at, budget, caps) && inGaps(head, words, dashes, first, Number.POSITIVE_INFINITY, at, budget, caps);
    const worded = caps && !dashes && words.length >= 4 ? byWords(head, words, first, at, budget) : null;
    const best = worded && (!lined || worded.rows.length * worded.headers.length > lined.rows.length * lined.headers.length) ? worded : lined;
    if (!best) continue;
    const to = first + best.rows.length - 1;
    out.push({ headers: best.headers, rows: best.rows, kind: "columns", from: i, to });
    i = to;
  }
  return out;
};

type Found = { headers: string[]; rows: string[][] };
interface Cell { text: string; from: number; to: number }

/** Columns kept apart by a stretch that is blank in the headings and in every row. */
function inGaps(head: Grid, words: Word[], dashes: Word[] | null, first: number, until: number, at: (i: number) => Grid | null, budget: { left: number }, caps: boolean): Found | null {
  const runOf = (w: Word) => (dashes && dashes.length > 1 ? dashes.filter((d) => d.from <= w.from).length - 1 : 0);
  const gaps: Gap[] = [];
  for (const [k, w] of words.entries()) {
    const next = words[k + 1];
    if (!next) break;
    if (dashes && dashes.length > 1) { if (runOf(w) !== runOf(next)) gaps.push({ from: w.to, to: next.from, strong: true }); }
    else gaps.push({ from: w.to, to: next.from, strong: next.from - w.to > 1 });
  }
  const start = words[0]?.from ?? 0;
  const lead: Gap | null = start > 1 && !dashes ? { from: 0, to: start, strong: false } : null;

  let end = until;
  for (;;) {
    const read = readRows(head, words, gaps, lead, first, end, at, budget);
    if (!read) return null;
    const { headers, cells, heads } = read, n = headers.length, need = Math.max(2, Math.ceil(n * 0.4));
    if (n < 2) return null;
    const short = cells.findIndex((r) => r.filter((c) => c.text).length < need);
    if (short === 0) return null;
    // A line after the table that broke no column is not a row of it.
    if (short > 0) { end = first + short; continue; }
    const column = (k: number) => cells.map((r) => r[k]).filter((c): c is Cell => !!c?.text);
    const same = (v: readonly number[], of: number | undefined) => v.filter((x) => x === of).length >= v.length * 0.9;
    const used = headers.map((_, k) => column(k)).map((c, k) => ({ c, h: heads[k] })).filter((x) => x.c.length);
    const lines = used.filter(({ c, h }) => {
      const from = c.map((x) => x.from), to = c.map((x) => x.to);
      return same(from, h?.from) || same(to, h?.to) || (c.length > 2 && (same(from, from[0]) || same(to, to[0])));
    });
    if (lines.length < used.length * 0.7) return null;
    const facts = headers.filter((_, k) => isFacts(cells.map((r) => r[k]?.text ?? ""))).length;
    const sure = dashes ? true : caps ? n >= 3 || cells.length >= 2 : n >= 3 && cells.length >= 2 && facts > 0;
    if (!sure || new Set(headers).size < n) return null;
    return { headers, rows: cells.map((r) => r.map((c) => c.text)) };
  }
}

function readRows(head: Grid, words: Word[], gaps: Gap[], lead: Gap | null, first: number, end: number, at: (i: number) => Grid | null, budget: { left: number }): { headers: string[]; heads: Cell[]; cells: Cell[][] } | null {
  const width = words[words.length - 1]?.from ?? 0, blank = new Uint8Array(width).fill(1), dead = new Set<Gap>(), rows: Grid[] = [];
  const open = (gap: Gap, g: Grid) => { for (let x = gap.from; x < gap.to; x++) if (blank[x] && blankAt(g, x)) return true; return false; };
  for (let i = first; i < end; i++) {
    const g = at(i);
    if (!g || DASHES.test(g.s) || budget.left-- <= 0) break;
    const shut = gaps.filter((gap) => !dead.has(gap) && !open(gap, g));
    if (shut.some((gap) => gap.strong)) break;
    for (const gap of shut) dead.add(gap);
    for (let x = 0; x < width; x++) if (blank[x] && !blankAt(g, x)) blank[x] = 0;
    rows.push(g);
  }
  if (!rows.length) return null;
  /** The middle of the widest blank stretch: text beside a value ("2 hours ago") stays with the value it is nearer to. */
  const cutIn = (gap: Gap): number => {
    let best = gap.from, size = 0;
    for (let x = gap.from; x < gap.to; x++) {
      let y = x;
      while (y < gap.to && blank[y]) y++;
      if (y - x >= size && y > x) { size = y - x; best = x; }
      if (y > x) x = y;
    }
    return best;
  };
  const cell = (g: Grid, from: number, to: number): Cell => {
    let a = from, b = Math.min(to, g.s.length);
    while (a < b && g.s[a] === " ") a++;
    while (b > a && g.s[b - 1] === " ") b--;
    return { text: slice(g, a, b), from: a, to: b };
  };
  let cuts = gaps.filter((gap) => !dead.has(gap)).map((gap) => ({ gap, at: cutIn(gap) }));
  // One space between two words of the headings: two headings, or one of two words ("CONTAINER ID", "Mounted on")? The rows say: where
  // a value stands off its heading's edge, or two values stand apart, this program puts one space between headings.
  const weak = cuts.map(({ gap, at: x }, k) => {
    if (gap.strong) return null;
    const from = cuts[k - 1]?.at ?? 0, to = cuts[k + 1]?.at ?? Number.POSITIVE_INFINITY, word = words.find((w) => w.from >= from);
    const pairs = rows.map((g) => [cell(g, from, x), cell(g, x, to)] as const);
    return { told: pairs.some(([a, b]) => a.text && b.text && (b.from - a.to > 1 || (a.to === gap.from && a.from !== word?.from))) };
  });
  const spaced = weak.some((w) => w?.told);
  cuts = cuts.filter(({ gap }, k) => { const w = weak[k]; return !w || w.told || (spaced && /[^\p{Ll}]/u.test(head.s[gap.to] ?? "a")); });
  if (lead) {
    const x = cutIn(lead);
    if (blank[x] && rows.some((g) => /[\p{L}\p{N}]/u.test(slice(g, 0, x)))) cuts.unshift({ gap: lead, at: x });
  }
  const edges = [0, ...cuts.map((c) => c.at), Number.POSITIVE_INFINITY];
  const split = (g: Grid): Cell[] => edges.slice(1).map((to, k) => cell(g, edges[k] ?? 0, to));
  const heads = split(head);
  return { headers: heads.map((h) => h.text), heads, cells: rows.map(split) };
}

/**
 * One word for each heading and the rest under the last one, as `ps` prints: a number too long for its column pushes the others to
 * the right, so no blank stretch is left. A word has to stand under its own heading, or have been pushed.
 */
function byWords(head: Grid, words: Word[], first: number, at: (i: number) => Grid | null, budget: { left: number }): Found | null {
  const n = words.length, rows: string[][] = [];
  for (let i = first; budget.left-- > 0; i++) {
    const g = at(i), got = g ? wordsOf(g.s) : [];
    if (!g || got.length < n) break;
    let pushed = 0;
    const fits = words.every((h, k) => {
      const w = got[k], before = got[k - 1], next = words[k + 1];
      if (!w) return false;
      if (before) pushed = Math.max(pushed, before.to + 1 - h.from);
      const on = (by: number) => w.from - by < h.to && w.to - by > h.from;
      const between = (by: number) => w.from - by >= (words[k - 1]?.to ?? 0) && (!next || w.to - by <= next.from);
      return on(0) || between(0) || (pushed > 0 && (on(pushed) || between(pushed)));
    });
    if (!fits) break;
    rows.push(got.slice(0, n).map((w, k) => slice(g, w.from, k === n - 1 ? g.s.length : w.to)));
  }
  const headers = words.map((w) => slice(head, w.from, w.to));
  const facts = headers.filter((_, k) => isFacts(rows.map((r) => r[k] ?? ""))).length;
  return rows.length && facts > 1 && new Set(headers).size === n ? { headers, rows } : null;
}
