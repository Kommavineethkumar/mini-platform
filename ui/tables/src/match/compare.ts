// Two lists of the same things, held against each other: which rows are only in one of them, which are in both and say something
// else, and in which columns. Rows go together by a column that names them, or, without one, only when all of them reads the same.
// Neither list is older here: `mine` is the table in front and `theirs` the other, and the view says which came first. Pure.
import { Work } from "../file/work";
import type { Sheet } from "../types";
import { likeness, readerOf, type Said } from "./cells";
import { type Pair, sharedColumns, type Steps } from "./pairs";

export interface Compared {
  /** The columns the rows went together by. Null: whole rows were compared. */
  key: Pair | null;
  /** Columns that are in both, in the order of the table in front, and those that are in one of them only. */
  shared: Pair[];
  onlyMine: number[];
  onlyTheirs: number[];
  /** Rows that are in one of them only. */
  mine: Int32Array;
  theirs: Int32Array;
  /** Rows that are in both, side by side: `changed.mine[i]` goes with `changed.theirs[i]`. */
  changed: { mine: Int32Array; theirs: Int32Array };
  same: { mine: Int32Array; theirs: Int32Array };
  /** For each shared column, in how many rows it changed. */
  counts: number[];
  /** Rows, of either table, whose key is in both and stands more than once in their own. */
  several: number;
  /** Rows, of either table, with nothing in the key column. */
  empty: number;
  /** Rows counted as the same that are not written quite alike. */
  eased: number;
}

/** Which of the shared columns say something else in two rows. */
export function differing(mine: Sheet, theirs: Sheet, shared: readonly Pair[]): (row: number, other: number) => number[] {
  const like = shared.map((p) => likeness(mine, theirs, p.mine, p.theirs));
  return (row, other) => { const out: number[] = []; for (let i = 0; i < like.length; i++) if (like[i]?.(row, other) === "different") out.push(i); return out; };
}

/** With more pairs than this to hold against each other, rows of one key go together as they stand. */
const MOST_NEAR = 2_500;

/** Rows by what they say: the first of each, the next one that says the same, and the rows that say nothing. */
interface Index { head: Map<Said, number>; next: Int32Array; none: number[] }
async function indexOf(rows: number, say: (row: number) => Said, work: Work, from: number, to: number): Promise<Index> {
  const head = new Map<Said, number>(), next = new Int32Array(rows).fill(-1), none: number[] = [];
  for (let r = rows - 1; r >= 0; r--) {
    if ((r & 255) === 255 && work.due()) await work.rest(to - ((to - from) * r) / rows);
    const v = say(r);
    if (v === "") { none.push(r); continue; }
    next[r] = head.get(v) ?? -1;
    head.set(v, r);
  }
  return { head, next, none: none.reverse() };
}
const run = (index: Index, first: number): number[] => { const out: number[] = []; for (let r = first; r >= 0; r = index.next[r] ?? -1) out.push(r); return out; };

export async function compareTables(mine: Sheet, theirs: Sheet, key: Pair | null, o: Steps = {}): Promise<Compared> {
  const work = new Work(o.signal, o.onProgress), named = sharedColumns(mine, theirs);
  // Two columns the person put together are one column, whatever each is called.
  const shared = !key || named.shared.some((p) => p.mine === key.mine && p.theirs === key.theirs) ? named.shared
    : [...named.shared.filter((p) => p.mine !== key.mine && p.theirs !== key.theirs), key].sort((a, b) => a.mine - b.mine);
  const holds = (side: "mine" | "theirs"): Set<number> => new Set(shared.map((p) => p[side])), inMine = holds("mine"), inTheirs = holds("theirs");
  const onlyMine = [...mine.columns.keys()].filter((c) => !inMine.has(c)), onlyTheirs = [...theirs.columns.keys()].filter((c) => !inTheirs.has(c));
  const saysA = shared.map((p) => readerOf(mine, p.mine, theirs.columns[p.theirs])), saysB = shared.map((p) => readerOf(theirs, p.theirs, mine.columns[p.mine]));
  // "" for a row with nothing in it: that is no row at all.
  const whole = (says: typeof saysA) => (row: number): string => { let out = "", any = false; for (const read of says) { const v = read(row); if (v !== "") any = true; out += `${v}\u0000`; } return any ? out : ""; };
  const wholeA = whole(saysA), wholeB = whole(saysB), like = shared.map((p) => likeness(mine, theirs, p.mine, p.theirs));
  const sayA = key ? readerOf(mine, key.mine, theirs.columns[key.theirs]) : wholeA, sayB = key ? readerOf(theirs, key.theirs, mine.columns[key.mine]) : wholeB;

  const b = await indexOf(theirs.rows, sayB, work, 0, 0.25), a = await indexOf(mine.rows, sayA, work, 0.25, 0.5);
  const to = new Int32Array(mine.rows).fill(-1), taken = new Uint8Array(theirs.rows);
  let several = 0, empty = 0;
  const join = (row: number, other: number): void => { to[row] = other; taken[other] = 1; };
  /** Rows with one key that do not read the same: the two that say the most alike go together first, so of the lines of one order the
   *  one that is gone is told as gone. Those that are equally alike, and very many of them, go one by one as they stand. */
  const joinNear = (rows: readonly number[], others: readonly number[]): void => {
    const near: { row: number; other: number; same: number }[] = [];
    if (rows.length * others.length > 1 && rows.length * others.length <= MOST_NEAR) {
      const there = others.map((r) => saysB.map((read) => read(r)));
      for (const row of rows) { const here = saysA.map((read) => read(row)); for (const [i, other] of others.entries()) near.push({ row, other, same: here.filter((v, k) => v !== "" && v === there[i]?.[k]).length }); }
      for (const p of near.sort((x, y) => y.same - x.same)) if (to[p.row] === -1 && !taken[p.other]) join(p.row, p.other);
      return;
    }
    for (const [i, r] of rows.entries()) { const at = others[i]; if (at !== undefined) join(r, at); }
  };
  /** Rows that all have one key, or none: first the ones that read the same, then, if they may, the ones that come nearest. */
  const joinMany = (rows: readonly number[], others: readonly number[], rest: boolean): void => {
    const by = new Map<string, number[]>();
    for (const r of [...others].reverse()) { const s = wholeB(r), l = by.get(s); if (l) l.push(r); else by.set(s, [r]); }
    const left: number[] = [];
    for (const r of rows) { const at = by.get(wholeA(r))?.pop(); if (at === undefined) left.push(r); else join(r, at); }
    if (rest) joinNear(left, others.filter((r) => !taken[r]));
  };
  let done = 0;
  for (const [v, row] of a.head) {
    if ((++done & 127) === 127 && work.due()) await work.rest(0.5 + (0.1 * done) / a.head.size);
    const other = b.head.get(v), alone = a.next[row] === -1;
    if (other === undefined) continue;
    if (alone && b.next[other] === -1) { join(row, other); continue; }
    const rows = run(a, row), others = run(b, other);
    if (key) { if (rows.length > 1) several += rows.length; if (others.length > 1) several += others.length; joinMany(rows, others, true); }
    else for (const [i, r] of rows.entries()) { const at = others[i]; if (at !== undefined) join(r, at); }
  }
  // Rows without a key go together only where nothing at all is different. A row with nothing in it is left out of the count.
  const blankA = new Uint8Array(mine.rows), blankB = new Uint8Array(theirs.rows);
  const saysSome = async (none: readonly number[], whole_: (row: number) => string, own: readonly number[], sheet: Sheet, blank: Uint8Array): Promise<number[]> => {
    const out: number[] = [];
    for (const r of none) {
      if (work.due()) await work.rest(0.6);
      if ((key && whole_(r)) || own.some((c) => sheet.text(r, c).trim())) out.push(r); else blank[r] = 1;
    }
    return out;
  };
  const noneA = await saysSome(a.none, wholeA, onlyMine, mine, blankA), noneB = await saysSome(b.none, wholeB, onlyTheirs, theirs, blankB);
  if (key) { empty = noneA.length + noneB.length; joinMany(noneA, noneB, false); }

  const out = { mine: [] as number[], changedMine: [] as number[], changedTheirs: [] as number[], sameMine: [] as number[], sameTheirs: [] as number[] }, counts = shared.map(() => 0);
  let eased = 0;
  for (let r = 0; r < mine.rows; r++) {
    if ((r & 127) === 127 && work.due()) await work.rest(0.6 + (0.4 * r) / mine.rows);
    const other = to[r] ?? -1;
    if (other < 0) { if (!blankA[r]) out.mine.push(r); continue; }
    let changed = false, soft = false;
    for (let i = 0; i < like.length; i++) {
      const l = like[i]?.(r, other);
      if (l === "different") { if (key) counts[i] = (counts[i] ?? 0) + 1; changed = true; } else if (l === "eased") soft = true;
    }
    // "$12" and "€12" had one number, and without a key a row that is not the same is another row.
    if (changed && !key) { out.mine.push(r); taken[other] = 0; } else if (changed) { out.changedMine.push(r); out.changedTheirs.push(other); } else { out.sameMine.push(r); out.sameTheirs.push(other); if (soft) eased++; }
  }
  const onlyThere: number[] = [];
  for (let r = 0; r < theirs.rows; r++) if (!taken[r] && !blankB[r]) onlyThere.push(r);
  work.say(1);
  return {
    key, shared, onlyMine, onlyTheirs, mine: Int32Array.from(out.mine), theirs: Int32Array.from(onlyThere), counts, several, empty, eased,
    changed: { mine: Int32Array.from(out.changedMine), theirs: Int32Array.from(out.changedTheirs) }, same: { mine: Int32Array.from(out.sameMine), theirs: Int32Array.from(out.sameTheirs) },
  };
}

/** Which of the two tables is the earlier one: new rows are those only in the other. */
export type Older = "mine" | "theirs";

/** Every difference as a table of its own: one line for each row that is new, gone or changed, with all of the row as it reads last. */
export async function differenceRows(mine: Sheet, theirs: Sheet, c: Compared, older: Older, o: Steps = {}): Promise<string[][]> {
  const work = new Work(o.signal, o.onProgress), late = older === "theirs", now = late ? mine : theirs, was = late ? theirs : mine, own = late ? "mine" : "theirs", old = late ? "theirs" : "mine";
  const added = late ? c.onlyMine : c.onlyTheirs, lost = late ? c.onlyTheirs : c.onlyMine, tell = differing(mine, theirs, c.shared), name = (s: Sheet, col: number): string => s.columns[col]?.name ?? "";
  const out: string[][] = [["Difference", "What changed", ...c.shared.map((p) => name(now, p[own])), ...added.map((x) => name(now, x)), ...lost.map((x) => name(was, x))]];
  const step = async (): Promise<void> => { if ((out.length & 127) === 127 && work.due()) await work.rest(0.5); };
  const nothing = (n: readonly unknown[]): string[] => n.map(() => "");
  for (const r of c[own]) { out.push(["New", "", ...c.shared.map((p) => now.text(r, p[own])), ...added.map((x) => now.text(r, x)), ...nothing(lost)]); await step(); }
  for (const r of c[old]) { out.push(["Gone", "", ...c.shared.map((p) => was.text(r, p[old])), ...nothing(added), ...lost.map((x) => was.text(r, x))]); await step(); }
  for (let i = 0; i < c.changed.mine.length; i++) {
    const a = c.changed.mine[i] ?? 0, b = c.changed.theirs[i] ?? 0, r = late ? a : b, before = late ? b : a;
    const what = tell(a, b).map((n) => { const p = c.shared[n] as Pair; return `${name(now, p[own])}: ${was.text(before, p[old]).trim() || "empty"} → ${now.text(r, p[own]).trim() || "empty"}`; }).join("; ");
    out.push(["Changed", what, ...c.shared.map((p) => now.text(r, p[own])), ...added.map((x) => now.text(r, x)), ...lost.map((x) => was.text(before, x))]);
    await step();
  }
  return out;
}
