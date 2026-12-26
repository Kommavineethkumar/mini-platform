// One payment over several categories: its parts are entries of their own, of the same day, that know they belong together
// (`Entry.part`). Each keeps what the whole one was known by (the file's row, the bank's id, the app that wrote it), so nothing brings
// the whole one in again while any of them is here. Pure.
import type { Entry, Part } from "./book";
import { markOf } from "./importPlan";
import type { Cash } from "./money";

/** The most parts one entry has. */
export const PARTS_MAX = 20;

/** What a part says of its own. The rest it has from the whole one. */
export interface PartOf { amount: number; cat: string; what?: string; note?: string }

/** The entries that take the place of `e`. The first keeps its id, so what links to it still finds it. */
export function partsOf(e: Entry, parts: readonly PartOf[], id: string, newId: () => string, cash: Cash): Entry[] {
  const { from: _from, note, part: _part, ...same } = e, src = e.src ?? markOf(e, cash);
  const whole: Part["whole"] = { what: e.what, cat: e.cat, ...(note ? { note } : {}), ...(e.src ? { src: e.src } : {}), ...(e.from ? { from: e.from } : {}) };
  return parts.map((p, at) => {
    const words = p.note ?? (at ? "" : note ?? "");
    return { ...same, id: at ? newId() : e.id, amount: p.amount, cat: p.cat, what: p.what ?? e.what, ...(words ? { note: words } : {}), src, part: { id, at, n: parts.length, of: e.amount, ...(at ? {} : { whole }) } };
  });
}

function groups(entries: readonly Entry[]): Map<string, Entry[]> {
  const all = new Map<string, Entry[]>();
  for (const e of entries) if (e.part) { const list = all.get(e.part.id); if (list) list.push(e); else all.set(e.part.id, [e]); }
  for (const list of all.values()) list.sort((a, b) => (a.part?.at ?? 0) - (b.part?.at ?? 0));
  return all;
}

export type Fits = "yes" | "missing" | "apart" | "sum";
/** Whether these parts of one entry can be put back together: all there, on one day, and still adding up. */
export function fits(parts: readonly Entry[]): Fits {
  const [first] = parts;
  if (!first?.part || parts.length !== first.part.n) return "missing";
  if (parts.some((p) => p.date !== first.date || !!p.back !== !!first.back)) return "apart";
  return parts.reduce((n, p) => n + p.amount, 0) === first.part.of ? "yes" : "sum";
}

/** The split entries among these whose parts can be put back together. */
export const intact = (entries: readonly Entry[]): Set<string> => new Set([...groups(entries)].flatMap(([id, parts]) => (fits(parts) === "yes" ? [id] : [])));

export const partsWith = (entries: readonly Entry[], id: string): Entry[] => groups(entries).get(id) ?? [];

/** The one entry again, as it was: what the parts said of their own goes. */
export function wholeOf(parts: readonly Entry[]): Entry | null {
  const [first] = parts;
  if (!first?.part) return null;
  const { part, note: _note, src: _src, ...same } = first;
  return { ...same, amount: part.of, ...(part.whole ?? { what: first.what, cat: first.cat }) };
}

/** The entries with the parts of one payment as one again, for what compares whole payments. Those on another day, or sent back, stay apart. */
export function asWholes(entries: readonly Entry[]): Entry[] {
  const at = new Map<string, number>(), out: Entry[] = [];
  for (const e of entries) {
    if (!e.part) { out.push(e); continue; }
    const key = `${e.part.id} ${e.date} ${!!e.back}`, i = at.get(key), before = i === undefined ? undefined : out[i], { part, ...one } = e;
    const said = part.whole ? { what: part.whole.what, cat: part.whole.cat } : {};
    if (i === undefined || !before) { at.set(key, out.length); out.push({ ...one, ...said }); } else out[i] = { ...before, ...said, amount: before.amount + e.amount };
  }
  return out;
}

/** What the parts are, for an undo that must not write over what came after it. */
export const leftIn = (parts: readonly Entry[]): { parts: unknown[] } => ({ parts: parts.map((p) => [p.id, p.date, p.amount, !!p.back, p.what, p.cat, p.note ?? ""]) });
