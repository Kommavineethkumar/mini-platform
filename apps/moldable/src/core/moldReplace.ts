// Moldable by talking: what happens when a new change contradicts one already accepted (sort by owner, then sort by total;
// "first 5", then "first 10"; "hide done", then "show only done"). The new one takes the old one's place when it is accepted, and
// keeps what it replaced (`Change.replaced`), so its Undo puts the old one back where it was. Changes that add up (two different
// columns hidden, "over 50" and "under 100") are not a contradiction and are both kept. Pure, like molds.ts.
import type { GroupOrder } from "./views";
import type { CellTest, Change, Mold } from "./molds";

/** A change another one took the place of, and where it stood in the list. */
export interface Replaced { at: number; change: Change }

/** How many replaced changes back an Undo can go; an older one is let go, so a change of mind does not grow without end. */
export const REPLACED_MAX = 5;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameTest = (a: CellTest, b: CellTest): boolean => JSON.stringify(a).toLowerCase() === JSON.stringify(b).toLowerCase();
/** The side of a number a test keeps to: two on one side ("over 50", "over 100") answer the same question, two sides are a range. */
const side = (t: CellTest): "low" | "high" | "date" | "text" =>
  t.is === "gt" || t.is === "gte" ? "low" : t.is === "lt" || t.is === "lte" ? "high" : t.is === "past" || t.is === "older" ? "date" : "text";

/** How groups are ordered, in words: "by size, largest first", "A to Z". */
export const orderWords = (o: GroupOrder): string =>
  o.by === "size" ? `by size, ${o.dir === "asc" ? "smallest" : "largest"} first` : o.dir === "asc" ? "A to Z" : "Z to A";

/** Whether `next` contradicts `old`, whose column is called `column` in the view now. */
function contradicts(old: Mold, column: string, next: Mold): boolean {
  switch (next.op) {
    case "sort": case "limit": case "expand": return old.op === next.op;
    case "group": return old.op === "group" || (!!next.order && old.op === "groupOrder");
    case "groupOrder": return old.op === "groupOrder" || (old.op === "group" && !!old.order);
    case "move": return old.op === "move" && same(column, next.column);
    case "rename": return old.op === "rename" && same(old.as, next.column);
    case "mark": return old.op === "mark" && same(column, next.column) && sameTest(old.test, next.test);
    case "format": return old.op === "format" && same(column, next.column)
      && ((!!old.symbol && !!next.symbol) || (old.places !== undefined && next.places !== undefined));
    case "filter":
      if (old.op !== "filter" || !same(column, next.column)) return false;
      if (old.keep !== next.keep) return sameTest(old.test, next.test);
      return side(old.test) === side(next.test) && (next.keep || side(next.test) !== "text");
    default: return false;
  }
}

/** The accepted changes `next` contradicts, with where they stand. Names are followed through the renames accepted since. */
export function replacedBy(changes: readonly Change[] | undefined, next: Mold): Replaced[] {
  const list = changes ?? [];
  return list.flatMap((change, at) => {
    const m = change.mold, later = list.slice(at + 1);
    const column = later.reduce((name, c) => (c.mold.op === "rename" && same(c.mold.column, name) ? c.mold.as : name), "column" in m ? m.column : "");
    if (!contradicts(m, column, next)) return [];
    // A change accepted since that names the new name would lose its column, so both renames are kept, one after the other.
    if (m.op === "rename" && later.some((c) => "column" in c.mold && same(c.mold.column, m.as))) return [];
    return [{ at, change }];
  });
}

const trimmed = (c: Change, deep: number): Change => {
  const { replaced, ...rest } = c;
  return replaced?.length && deep > 0 ? { ...rest, replaced: replaced.map((r) => ({ at: r.at, change: trimmed(r.change, deep - 1) })) } : rest;
};

const idsOf = (changes: readonly Change[]): string[] => changes.flatMap((c) => [c.id, ...idsOf((c.replaced ?? []).map((r) => r.change))]);

/** The next free id for an accepted change on a tool (`c1`, `c2`, ...), clear of the ones an Undo may bring back. */
export function nextChangeId(changes: readonly Change[] | undefined): string {
  const used = new Set(idsOf(changes ?? []));
  for (let n = 1; ; n++) if (!used.has(`c${n}`)) return `c${n}`;
}

/** The accepted changes with `next` added, in place of those it contradicts. `next` comes back as it was added. */
export function acceptChange(changes: readonly Change[] | undefined, next: Change): { changes: Change[]; added: Change } {
  const list = changes ?? [], old = replacedBy(list, next.mold);
  let { mold, says } = next;
  const was = old.map((r) => r.change);
  if (mold.op === "rename") {
    // The first name is the one the view builds, so the rename starts from there.
    const first = was.find((c) => c.mold.op === "rename")?.mold;
    if (first?.op === "rename") { mold = { ...mold, column: first.column }; says = `Rename "${first.column}" to "${mold.as}"`; }
  } else if (mold.op === "groupOrder") {
    const order: GroupOrder = { by: mold.by, dir: mold.dir };
    const group = was.find((c) => c.mold.op === "group");
    if (group?.mold.op === "group") { mold = { ...group.mold, order }; says = `${group.says.split(", the groups ")[0]}, the groups ${orderWords(order)}`; }
  }
  const { replaced: _, ...rest } = next;
  const added: Change = trimmed({ ...rest, id: nextChangeId(list), mold, says, ...(old.length ? { replaced: old } : {}) }, REPLACED_MAX);
  return { changes: [...list.filter((c) => !was.includes(c)), added], added };
}

/** The accepted changes without change `id`, and with what it had replaced back in its place. */
export function undoChange(changes: readonly Change[] | undefined, id: string): Change[] {
  const list = changes ?? [];
  const out = list.filter((c) => c.id !== id);
  for (const r of list.find((c) => c.id === id)?.replaced ?? []) out.splice(Math.min(r.at, out.length), 0, r.change);
  return out;
}
