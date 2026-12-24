// Looking a table over for what is untidy in it, column by column. Each different text of a column is judged once, however many
// rows have it, and the work is done in short turns, so 200,000 rows never hold the window and the look can be stopped.
import { Work } from "../file/work";
import type { FileSheet } from "../types";
import { alike, clean, indents } from "./clean";
import { datesIn, seen as seenDate } from "./dates";
import { numbersIn } from "./numbers";
import { holdsCodes, spellings, type Spelling } from "./spelling";
import type { Finding, Part, What } from "./types";

export interface LookOptions { signal?: AbortSignal; /** 0 to 1. */ onProgress?: (done: number) => void }

/** What spoils an answer the most comes first; how many rows it is in only settles the rest. */
const WEIGHT = { uncounted: 1000, repeated: 900, clash: 850, splits: 800, asWords: 750, spelling: 700, numbers: 500, dates: 450, near: 400, spaces: 300, rows: 200, columns: 100 };
/** With more words than this to put right in one column, they are one finding with a line for each. */
const APART = 4;

interface Read { list: string[]; counts: Uint32Array; code: Int32Array }
/** Two sums over a text. Rows whose sums agree are compared cell by cell. */
function sums(s: string): [number, number] { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) + c) | 0; } return [a, b]; }

export async function look(sheet: FileSheet, opts: LookOptions = {}): Promise<Finding[]> {
  const n = sheet.rows, width = sheet.columns.length, work = new Work(opts.signal, opts.onProgress), out: Finding[] = [];
  work.check();
  if (!n || !width) return out;
  const one = new Int32Array(n), two = new Int32Array(n), filled = new Uint8Array(n), empty: number[] = [], spaces: Part[] = [];
  const pause = async (c: number, part: number): Promise<void> => { if (work.due()) await work.rest((c + part) / (width + 1)); };
  const free = (row: number, col: number): boolean => !sheet.formulas || sheet.formula(row, col) === null;

  for (let c = 0; c < width; c++) {
    const column = sheet.columns[c];
    if (!column) continue;
    const words: Read = { list: [], counts: new Uint32Array(0), code: new Int32Array(n) }, known = new Map<string, number>(), { list, code } = words, counts: number[] = [], one1: number[] = [], two1: number[] = [], holds: boolean[] = [];
    let any = false, seen = "", at = -1;
    for (let r = 0; r < n; r++) {
      const text = sheet.text(r, c);
      // Files often come in the order of a column: the same text again needs no looking up.
      if (at < 0 || text !== seen) {
        at = known.get(text) ?? -1; seen = text;
        if (at < 0) { at = list.length; known.set(text, at); list.push(text); counts.push(0); const [a, b] = sums(text); one1.push(a); two1.push(b); holds.push(clean(text) !== ""); }
      }
      counts[at]++; code[r] = at;
      one[r] = (Math.imul(one[r] ?? 0, 0x01000193) ^ (one1[at] ?? 0)) | 0; two[r] = (Math.imul(two[r] ?? 0, 31) + (two1[at] ?? 0)) | 0;
      if (holds[at]) { any = true; const f = filled[r] ?? 0; if (f < 255) filled[r] = f + 1; }
      if ((r & 511) === 511) await pause(c, (r / n) * 0.6);
    }
    if (!any) { if (!column.unnamed && n > 1 && (!sheet.formulas || nothingWorkedOut(sheet, c))) empty.push(c); continue; }

    words.counts = Uint32Array.from(counts);
    const taken = new Set<number>(), here = (kind: string): string => `${kind}\n${column.name}`;
    const jobs: { finding: Finding; to: Map<number, Part> }[] = [];
    const job = (what: What, key: string, column1: number, weight: number, list1: { word: number; to: string; sure?: boolean }[], more: Partial<Finding> = {}): Finding => {
      const id = `${here(what)}\n${key}`, to = new Map<number, Part>();
      for (const m of list1) { to.set(m.word, { id: `${id}\n${list[m.word]}`, column: c, from: list[m.word] ?? "", to: m.to, rows: [], sure: m.sure ?? true }); taken.add(m.word); }
      const finding: Finding = { id, what, column: column1, weight, ...more, parts: [...to.values()] };
      jobs.push({ finding, to });
      return finding;
    };
    const unclear: { finding: Finding; words: Set<number> }[] = [];
    const doubt = (finding: Finding, list1: number[]): void => { if (list1.length) { finding.unclear = { rows: [], such: (list[list1[0] ?? 0] ?? "").trim() }; unclear.push({ finding, words: new Set(list1) }); } };
    await pause(c, 0.6);

    // ---- figures and dates
    let worded: Uint32Array | undefined;
    const asWords = sheet.asWords;
    if (asWords) { worded = new Uint32Array(list.length); for (let r = 0; r < n; r++) { if (asWords.call(sheet, r, c)) worded[code[r] ?? 0]++; if ((r & 511) === 511) await pause(c, 0.6 + (r / n) * 0.1); } }
    const first = new Int32Array(list.length).fill(-1);
    for (let r = n - 1; r >= 0; r--) first[code[r] ?? 0] = r;
    const f = await numbersIn(column, { list, counts, key: (w) => sheet.key(first[w] ?? 0, c), ...(worded ? { worded } : {}) }, () => pause(c, 0.7));
    if (f) {
      const lost = f.mended.reduce((m, x) => m + (x.uncounted ? counts[x.word] ?? 0 : 0), 0);
      doubt(job("numbers", "", c, lost || !f.mended.length ? WEIGHT.uncounted : worded ? WEIGHT.asWords : WEIGHT.numbers, f.mended, { ...(lost ? { uncounted: lost } : {}), ...(worded ? { asNumbers: true } : {}) }), f.unclear);
    }
    await pause(c, 0.75);
    // A day that a workbook keeps as a day is shown as its cell is set to, which is not for typing to change.
    // Days first and months first in one column fit neither, so the sheet reads them as words.
    const dated = column.kind === "date" || (column.kind === "text" && list.length > 1 && list.slice(0, 40).filter((s) => seenDate(s)).length * 2 > Math.min(40, list.length));
    if (dated && (!worded || list.every((s, i) => !s.trim() || worded?.[i] === counts[i]))) {
      const d = await datesIn(list, counts, () => pause(c, 0.75));
      if (d) doubt(job("dates", "", c, d.clash ? WEIGHT.clash : WEIGHT.dates, d.mended), d.unclear);
    }
    await pause(c, 0.8);

    // ---- words
    const text = column.kind === "text" || column.kind === "yesno", indented = text && indents(list.length > 20_000 ? list.slice(0, 20_000) : list), code1 = holdsCodes(column.name, words), how = { indented, code: code1 };
    if (text) {
      const found = spellings(column.name, words, how).map((s) => ({ ...s, slips: s.slips.filter((x) => !taken.has(x.word)) })).filter((s) => s.slips.length && (column.kind === "text" || s.sure))
        // Where only spaces differ the names look the same: those are the finding about spaces.
        .filter((s) => s.slips.some((x) => alike(list[x.word] ?? "", how) !== s.to));
      // Answers put capitals and spaces at the ends together by themselves; what else differs makes groups of its own.
      const fold = (w: string): string => w.trim().toLowerCase(), splits = (s: Spelling): boolean => new Set([fold(s.to), ...s.slips.filter((x) => x.sure).map((x) => fold(list[x.word] ?? ""))]).size > 1;
      const weigh = (s: Spelling): number => (!s.sure ? WEIGHT.near : splits(s) ? WEIGHT.splits : WEIGHT.spelling);
      if (found.length > APART) job("spelling", "", c, Math.max(...found.slice(0, 200).map(weigh)), found.flatMap((s) => s.slips));
      else for (const s of found) {
        // The word the others become is one of the parts too, for the person may choose another.
        const own = known.get(s.to);
        job("spelling", s.to.toLowerCase(), c, weigh(s), [...(own === undefined ? [] : [{ word: own, to: s.to }]), ...s.slips], { ways: s.ways });
      }
    }
    await pause(c, 0.9);
    const spaced = new Map<number, Part>();
    for (let i = 0; i < list.length; i++) {
      const s = list[i] ?? "";
      if ((i & 255) === 255) await pause(c, 0.9);
      if (taken.has(i) || !s) continue;
      let to = clean(s, how);
      // A space that does not break the line looks like any other: it only matters where the same words are there with a common one.
      if (text && to.includes("\u00a0")) { const plain = alike(s, how); if (known.has(plain)) to = plain; }
      // In a workbook a figure written anew would turn into a number, and that is asked about on its own.
      if (to !== s && !(worded && /^[^\p{L}]*\d[^\p{L}]*$/u.test(to))) spaced.set(i, { id: `spaces\n${column.name}\n${s}`, column: c, from: s, to, rows: [], sure: true });
    }
    if (spaced.size) jobs.push({ finding: { id: "spaces", what: "spaces", column: c, weight: 0, parts: [] }, to: spaced });

    // ---- the rows of each
    if (jobs.length) {
      const wanted = new Map<number, number[]>();
      for (const j of jobs) for (const [w, part] of j.to) wanted.set(w, part.rows as number[]);
      const doubted = new Map<number, number[]>();
      for (const u of unclear) for (const w of u.words) doubted.set(w, u.finding.unclear?.rows as number[]);
      const only = f && worded ? new Set(f.mended.map((m) => m.word)) : null;
      for (let r = 0; r < n; r++) {
        const w = code[r] ?? 0, rows = wanted.get(w);
        if (rows && free(r, c) && !(only?.has(w) && asWords && !asWords.call(sheet, r, c))) rows.push(r);
        doubted.get(w)?.push(r);
        if ((r & 511) === 511) await pause(c, 0.92 + (r / n) * 0.08);
      }
      for (const { finding, to } of jobs) {
        const parts = [...to.values()].filter((p) => p.rows.length);
        if (finding.id === "spaces") for (const p of parts) spaces.push(p); else if (parts.length || finding.unclear?.rows.length) out.push({ ...finding, parts: parts.sort((a, b) => Number(b.sure) - Number(a.sure) || b.rows.length - a.rows.length) });
      }
    }
  }

  if (spaces.length) { const cols = new Set(spaces.map((p) => p.column)); out.push({ id: "spaces", what: "spaces", column: cols.size === 1 ? spaces[0]?.column ?? -1 : -1, parts: spaces, weight: WEIGHT.spaces }); }
  if (empty.length && empty.length < width) out.push({ id: "empty-columns", what: "empty-columns", column: empty.length === 1 ? empty[0] ?? -1 : -1, weight: WEIGHT.columns, parts: empty.map((c) => ({ id: `empty-columns\n${sheet.columns[c]?.name}`, column: c, from: sheet.columns[c]?.name ?? "", to: "", rows: [], sure: true })) });

  // ---- whole rows
  const bare: number[] = [], sets = new Map<number, number[]>(), parts: Part[] = [];
  for (let r = 0; r < n; r++) {
    if (!filled[r]) { if (blank(sheet, r)) bare.push(r); } else if ((filled[r] ?? 0) > 1) {
      const k = (one[r] ?? 0) * 2097152 + ((two[r] ?? 0) & 0x1fffff), set = sets.get(k);
      if (set) set.push(r); else sets.set(k, [r]);
    }
    if ((r & 511) === 511) await pause(width, (r / n) * 0.7);
  }
  if (bare.length && bare.length < n) out.push({ id: "empty-rows", what: "empty-rows", column: -1, weight: WEIGHT.rows, parts: [{ id: "empty-rows", column: -1, from: "", to: "", rows: bare, sure: true }] });
  let again = 0;
  for (const set of sets.values()) {
    if (set.length < 2) continue;
    // Rows that only share a sum go into sets of their own.
    const heads: { kept: number; rows: number[] }[] = [];
    for (const r of set) { const h = heads.find((x) => equal(sheet, x.kept, r)); if (h) h.rows.push(r); else heads.push({ kept: r, rows: [] }); await pause(width, 0.8); }
    for (const h of heads) if (h.rows.length) {
      const says = sheet.columns.map((_, c) => clean(sheet.text(h.kept, c))).filter(Boolean);
      again += h.rows.length;
      // Two cells that agree say little: "Coffee, 3" can be bought twice.
      parts.push({ id: `repeated\n${says.join("\n")}`, column: -1, from: says.slice(0, 4).join(" · "), to: "", rows: h.rows, sure: says.length > 2, kept: h.kept });
    }
  }
  // Where most rows are there more than once, the table counts things and does not list them.
  if (parts.length && again * 2 <= n) out.push({ id: "repeated", what: "repeated", column: -1, weight: WEIGHT.repeated, parts: parts.sort((a, b) => (a.kept ?? 0) - (b.kept ?? 0)) });
  work.say(1);
  return out.sort((a, b) => b.weight - a.weight || rowsOf(b) - rowsOf(a));
}

/** How many cells or rows a finding would change with every part of it. */
export const rowsOf = (f: Pick<Finding, "parts">): number => f.parts.reduce((n, p) => n + p.rows.length, 0);

const nothingWorkedOut = (sheet: FileSheet, col: number): boolean => { for (let r = 0; r < sheet.rows; r++) if (sheet.formula(r, col) !== null) return false; return true; };
const blank = (sheet: FileSheet, row: number): boolean => !sheet.formulas || sheet.columns.every((_, c) => sheet.formula(row, c) === null);
/** The same in every cell, the decimals that are not shown among them. */
const equal = (sheet: FileSheet, a: number, b: number): boolean => sheet.columns.every((_, c) => sheet.text(a, c) === sheet.text(b, c) && sheet.key(a, c) === sheet.key(b, c));
