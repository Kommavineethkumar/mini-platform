// Which column of one table goes with which of another: by what the columns are called and, above all, by how many of the values
// of one are found in the other. It only suggests; the person sees how many matched and can press the columns to change them. Pure.
import { splitName, single } from "../ask/names";
import { Work } from "../file/work";
import type { Sheet } from "../types";
import { type Reader, readerOf, type Said } from "./cells";

/** A column of the table in front, and one of the other. */
export interface Pair { mine: number; theirs: number }
export interface Steps { signal?: AbortSignal; onProgress?: (done: number) => void }
export interface Suggested { pair: Pair; /** How much of the first column is in the second, from 0 to 1, among the values looked at. */ hits: number; score: number }

const SAMPLE = 400, RUN = 40, MOST_THEIRS = 12, LONG = 50_000;
const NAMING = /^(id|uid|uuid|guid|no|nr|num|number|code|ref|reference|key|sku)$/;
/** The words of a name, with all the words for "number that names it" as one. */
const wordsOf = (name: string): string[] => { const w = splitName(name).map(single).map((x) => (NAMING.test(x) ? "id" : x)); return w.length ? w : /#/.test(name) ? ["id"] : []; };
const isNaming = (words: readonly string[]): boolean => words.includes("id") || words.some((w) => /^(email|mail|isbn|ean|barcode|phone|username)$/.test(w));

/** How far two names mean the same column, from 0 to 1. `file` is what the other table is called: "Number" in "Customers" is a customer number. */
export function alike(mine: string, theirs: string, file = ""): number {
  if (mine.trim().toLowerCase() === theirs.trim().toLowerCase()) return 1;
  const a = wordsOf(mine), b = wordsOf(theirs);
  if (!a.length || !b.length) return 0;
  if ([...a].sort().join(" ") === [...b].sort().join(" ")) return 0.95;
  if (b.every((w) => w === "id") && file) { const with_ = new Set([...wordsOf(file.replace(/\.[a-z]+$/i, "")), "id"]); if (a.every((w) => with_.has(w))) return 0.9; }
  const both = a.filter((w) => b.includes(w) && w !== "id").length;
  if (both) return 0.3 + (0.5 * both) / Math.max(a.length, b.length);
  return a.includes("id") && b.includes("id") ? 0.35 : 0;
}

/** Some of the rows, in a few stretches from all over the table: a sheet reads its numbers a stretch at a time, so single rows would read all of it. */
const spreadRows = (n: number): number[] => (n <= SAMPLE ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: SAMPLE }, (_, i) => Math.floor((Math.floor(i / RUN) * (n - RUN)) / (SAMPLE / RUN - 1)) + (i % RUN)));
const NUMBERS = { kind: "number" as const };
/** Text is read as a number too: at this point it is not known yet what a column will be held against. */
const loose = (sheet: Sheet, col: number): Reader => readerOf(sheet, col, sheet.columns[col]?.kind === "text" ? NUMBERS : undefined);

interface Values { set: Set<Said>; filled: number }
async function everyValue(sheet: Sheet, col: number, work: Work, from: number, to: number): Promise<Values> {
  const read = loose(sheet, col), set = new Set<Said>();
  let filled = 0;
  for (let r = 0; r < sheet.rows; r++) {
    if ((r & 255) === 255 && work.due()) await work.rest(from + ((to - from) * r) / sheet.rows);
    const v = read(r);
    if (v !== "") { filled++; set.add(v); }
  }
  return { set, filled };
}
const someValues = (sheet: Sheet, col: number): Values => {
  const read = loose(sheet, col), set = new Set<Said>();
  let filled = 0;
  for (const r of spreadRows(sheet.rows)) { const v = read(r); if (v !== "") { filled++; set.add(v); } }
  return { set, filled };
};

/** What tells against a column as the one to match by, whatever its values are: an amount is found among other amounts by chance. */
function weight(sheet: Sheet, col: number): number {
  const c = sheet.columns[col];
  if (!c || c.kind === "yesno" || c.look.percent) return 0;
  return c.kind === "date" ? 0.5 : c.kind === "number" && c.adds ? 0.35 : c.kind === "number" && c.look.decimals ? 0.2 : 1;
}

/**
 * Pairs of columns to match by, best first. With nothing in common the best one goes by names alone and has no hits.
 * `file` is the name of the other file; `mine` holds the search to one column of the table in front.
 */
export async function suggestPairs(mine: Sheet, theirs: Sheet, o: Steps & { file?: string; mine?: number } = {}): Promise<Suggested[]> {
  const work = new Work(o.signal, o.onProgress), ofMine = mine.columns.flatMap((_, i) => (o.mine === undefined || o.mine === i ? [i] : [])), out: Suggested[] = [];
  const names = (a: number, b: number): number => alike(mine.columns[a]?.name ?? "", theirs.columns[b]?.name ?? "", o.file);
  const likely: { col: number; at: number }[] = [];
  for (const [col] of theirs.columns.entries()) {
    if (work.due()) await work.rest(0.02);
    const { set, filled } = someValues(theirs, col);
    likely.push({ col, at: weight(theirs, col) * (filled ? set.size / filled : 0) + ofMine.reduce((n, a) => Math.max(n, names(a, col)), 0) });
  }
  likely.sort((a, b) => b.at - a.at || a.col - b.col);
  const some: { col: number; values: Values }[] = [];
  for (const col of ofMine) { if (work.due()) await work.rest(0.05); some.push({ col, values: someValues(mine, col) }); }
  const looked = likely.slice(0, theirs.rows > LONG ? MOST_THEIRS / 2 : MOST_THEIRS);
  for (const [i, { col }] of looked.entries()) {
    const all = await everyValue(theirs, col, work, 0.05 + (0.95 * i) / looked.length, 0.05 + (0.95 * (i + 1)) / looked.length), alone = all.filled ? all.set.size / all.filled : 0;
    for (const m of some) {
      if (work.due()) await work.rest(0.05 + (0.95 * (i + 1)) / looked.length);
      let found = 0;
      for (const v of m.values.set) if (all.set.has(v)) found++;
      const hits = m.values.set.size ? found / m.values.set.size : 0, name = names(m.col, col);
      // The first of two columns that are as good stands further left, which is where a table keeps what names its rows.
      const score = hits ? hits * alone * weight(mine, m.col) * weight(theirs, col) * (0.4 + 0.6 * name) * (isNaming(wordsOf(mine.columns[m.col]?.name ?? "")) ? 1 : 0.8) : name * 0.001;
      out.push({ pair: { mine: m.col, theirs: col }, hits, score: score - (m.col + col) * 1e-7 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** The columns two tables share, by name, whatever their order. Two of one name go together in the order they stand. */
export function sharedColumns(mine: Sheet, theirs: Sheet): { shared: Pair[]; onlyMine: number[]; onlyTheirs: number[] } {
  const free = new Set(theirs.columns.keys()), to = new Map<number, number>();
  for (const key of [(n: string) => n.trim().toLowerCase(), (n: string) => splitName(n).join(" ")]) {
    for (const [i, c] of mine.columns.entries()) {
      const name = key(c.name);
      if (to.has(i) || !name) continue;
      for (const j of free) if (key(theirs.columns[j]?.name ?? "") === name) { to.set(i, j); free.delete(j); break; }
    }
  }
  return { shared: [...to].sort((a, b) => a[0] - b[0]).map(([m, t]) => ({ mine: m, theirs: t })), onlyMine: [...mine.columns.keys()].filter((i) => !to.has(i)), onlyTheirs: [...free] };
}

const KEY_ALONE = 0.98, KEY_HITS = 0.1;
/**
 * The column to tell the rows of two lists apart by, or null when there is none that will do: then whole rows are compared. It has
 * to be (nearly) all different in both, and some of it in both.
 */
export async function suggestKey(mine: Sheet, theirs: Sheet, o: Steps & { file?: string } = {}): Promise<Pair | null> {
  const { shared } = sharedColumns(mine, theirs), at = new Map(shared.map((p) => [p.mine, p.theirs]));
  const some = await suggestPairs(mine, theirs, o), work = new Work(o.signal);
  // A column that is in both under one name comes before two that only happen to hold the same.
  const able = some.filter((s) => s.hits >= KEY_HITS && (at.get(s.pair.mine) === s.pair.theirs || (!at.has(s.pair.mine) && !shared.some((p) => p.theirs === s.pair.theirs) && s.score > 0.2)));
  able.sort((a, b) => Number(at.has(b.pair.mine)) - Number(at.has(a.pair.mine)) || b.score - a.score);
  for (const { pair } of able.slice(0, 5)) {
    const c = mine.columns[pair.mine], naming = isNaming(wordsOf(c?.name ?? ""));
    // Prices may all differ and still name nothing.
    if (!naming && c?.kind === "number" && (c.adds || c.look.decimals)) continue;
    let good = true;
    for (const [sheet, col] of [[mine, pair.mine], [theirs, pair.theirs]] as const) { const v = await everyValue(sheet, col, work, 0, 1); good &&= v.filled >= sheet.rows * 0.9 && v.set.size >= v.filled * KEY_ALONE; }
    if (good) return pair;
  }
  return null;
}
