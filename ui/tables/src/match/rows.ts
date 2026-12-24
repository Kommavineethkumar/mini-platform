// The rows of another table that go with the rows of this one, by a column of each. A row here never becomes two: where the other
// table has a key several times, its first row is taken, and how often that was so is told. An empty cell goes with nothing. Pure.
import { Work } from "../file/work";
import type { Sheet } from "../types";
import { countEased, type Eased, noneEased, readerOf, type Said } from "./cells";
import type { Pair, Steps } from "./pairs";

export interface Match {
  pair: Pair;
  /** For each row here, the row of the other table, or -1. */
  to: Int32Array;
  found: number;
  /** Rows here with nothing in the column. */
  empty: number;
  /** Rows whose key stands several times in the other table. The first of those rows was taken. */
  several: { rows: number; example: string };
  /** Of the rows that found one, those whose keys are not written alike. */
  eased: Eased;
  /** Rows that found none, and would have but for zeros in front: "00731" here and "731" there. They are told, never matched. */
  zeros: { rows: number; example?: readonly [mine: string, theirs: string] };
}

const DIGITS = /^0*(\d+)$/;
/** Digits without the zeros in front, or null for anything that is not all digits. */
const bare = (s: string): string | null => DIGITS.exec(s.trim())?.[1] ?? null;

export async function matchRows(mine: Sheet, theirs: Sheet, pair: Pair, o: Steps = {}): Promise<Match> {
  const work = new Work(o.signal, o.onProgress), read = readerOf(mine, pair.mine, theirs.columns[pair.theirs]), readTheirs = readerOf(theirs, pair.theirs, mine.columns[pair.mine]);
  const first = new Map<Said, number>(), again = new Set<Said>(), all = mine.rows + theirs.rows || 1;
  for (let r = 0; r < theirs.rows; r++) {
    if ((r & 255) === 255 && work.due()) await work.rest(r / all);
    const v = readTheirs(r);
    if (v === "") continue;
    if (first.has(v)) again.add(v); else first.set(v, r);
  }
  const to = new Int32Array(mine.rows).fill(-1), out: Match = { pair, to, found: 0, empty: 0, several: { rows: 0, example: "" }, eased: noneEased(), zeros: { rows: 0 } }, lost: number[] = [];
  for (let r = 0; r < mine.rows; r++) {
    if ((r & 255) === 255 && work.due()) await work.rest((theirs.rows + r) / all);
    const v = read(r);
    if (v === "") { out.empty++; continue; }
    const at = first.get(v);
    if (at === undefined) { if (bare(mine.text(r, pair.mine)) !== null) lost.push(r); continue; }
    to[r] = at;
    out.found++;
    if (again.has(v)) { out.several.rows++; out.several.example ||= mine.text(r, pair.mine).trim(); }
    countEased(out.eased, mine.text(r, pair.mine), theirs.text(at, pair.theirs), v);
  }
  if (!lost.length) return out;
  const short = new Map<string, number>();
  for (let r = 0; r < theirs.rows; r++) {
    if ((r & 255) === 255 && work.due()) await work.rest(1);
    const b = bare(theirs.text(r, pair.theirs));
    if (b !== null && !short.has(b)) short.set(b, r);
  }
  for (const r of lost) {
    const s = mine.text(r, pair.mine), at = short.get(bare(s) ?? "");
    if (at === undefined) continue;
    out.zeros.rows++;
    out.zeros.example ??= [s.trim(), theirs.text(at, pair.theirs).trim()];
  }
  return out;
}

/** The rows that found none. */
export const unmatched = (m: Match): number[] => { const out: number[] = []; for (let r = 0; r < m.to.length; r++) if (m.to[r] === -1) out.push(r); return out; };

/** Names for columns that come from another table: one that is taken here says which table it is from. */
export function namesFor(mine: Sheet, theirs: Sheet, columns: readonly number[], from: string): string[] {
  const taken = new Set(mine.columns.map((c) => c.name.trim().toLowerCase())), free = (n: string): boolean => !taken.has(n.toLowerCase());
  return columns.map((c) => {
    const name = theirs.columns[c]?.name ?? "";
    let as = free(name) ? name : `${name} (${from})`;
    for (let n = 2; !free(as); n++) as = `${name} (${from} ${n})`;
    taken.add(as.toLowerCase());
    return as;
  });
}
