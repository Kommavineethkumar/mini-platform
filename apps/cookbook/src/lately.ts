// When a dish was last on one's own plan and when it is next, and the orders the list of dishes can be in. Pure but for the hook at
// the end, which keeps the order that was picked on this device.
import { useEffect, useState } from "preact/hooks";
import type { History } from "./cooked";
import { addDays, dayInWords } from "./days";
import { type DishRow, flat } from "./dish";
import { here, keep, kept, OPEN } from "./unfinished";
import { inTurn } from "./weekFill";
import type { WeekOut } from "./worker";

/** How far back "lately" goes, and how far ahead a planned dish is named. As many as the worker gives at once, and what a dish can be planned for. */
export const LATELY_DAYS = 31, AHEAD_DAYS = 14;

/** The day a dish was last planned for before today, and the first day from today on. */
export interface When { last?: string; next?: string }
/** What is on one's own plan around today: by dish, and by day. */
export interface Around { when: ReadonlyMap<string, When>; on: ReadonlyMap<string, readonly string[]> }
export const NOTHING_AROUND: Around = { when: new Map(), on: new Map() };

export function around(days: readonly Pick<WeekOut["days"][number], "date" | "meals">[], today: string): Around {
  const when = new Map<string, When>(), on = new Map<string, readonly string[]>();
  for (const { date, meals } of days) {
    if (meals.length) on.set(date, meals.map((m) => m.name));
    for (const { dish } of meals) {
      if (!dish) continue;
      const w = when.get(dish) ?? {};
      when.set(dish, date < today ? { ...w, last: w.last && w.last > date ? w.last : date } : { ...w, next: w.next && w.next < date ? w.next : date });
    }
  }
  return { when, on };
}
/** "Planned for Tuesday", or with `last` also "Last planned Thursday 3 December". */
export const whenText = (w: When | undefined, today: string, last = false): string => (w?.next ? `Planned for ${dayInWords(w.next, today)}` : last && w?.last ? `Last planned ${dayInWords(w.last, today)}` : "");

/** The first of these days that nothing is planned for. */
export const firstFree = (on: ReadonlyMap<string, readonly string[]>, from: string, count: number): string | undefined => Array.from({ length: count }, (_, i) => addDays(from, i)).find((d) => !on.get(d)?.length);

export const ORDERS = [{ value: "name", label: "A to Z" }, { value: "quick", label: "Quickest first" }, { value: "loved", label: "Favourites first" }, { value: "lately", label: "Not planned lately first" }] as const;
export type Order = (typeof ORDERS)[number]["value"];
const isOrder = (v: unknown): v is Order => ORDERS.some((o) => o.value === v);

/** Rows that come in the order of their names. Without a time a dish is not known to be quick, and one that is planned already comes last. */
export function inOrderOf<T extends DishRow>(rows: readonly T[], order: Order, when: Around["when"], made: ReadonlyMap<string, History> = new Map()): readonly T[] {
  // What was loved and is made often, down to what they do not want again.
  if (order === "loved") { const rank = (r: T): number => { const h = made.get(r.id); return h ? ({ loved: 2000, good: 0, no: -2000 }[h.verdict ?? "good"] ?? 0) + Math.min(h.times, 999) : 0; }; return [...rows].sort((a, b) => rank(b) - rank(a)); }
  if (order === "quick") return [...rows].sort((a, b) => (a.minutes ?? Number.POSITIVE_INFINITY) - (b.minutes ?? Number.POSITIVE_INFINITY) || (flat(a.name) < flat(b.name) ? -1 : 1));
  if (order === "lately") return inTurn(rows, new Map([...when].flatMap(([id, w]) => { const day = w.next ?? w.last; return day ? [[id, day]] : []; }))) as T[];
  return rows;
}

const KEY = `${OPEN}order`;
/** The order that was picked, there again the next time. `place`: another workspace has its own. */
export function useOrder(place: string | undefined): [Order, (o: Order) => void] {
  const [order, setOrder] = useState<Order>("name");
  useEffect(() => { let live = true; void kept(KEY, here()).then((v) => { const o = (v as { order?: unknown } | null)?.order; if (live) setOrder(isOrder(o) ? o : "name"); }); return () => { live = false; }; }, [place]);
  return [order, (o) => { setOrder(o); void keep(KEY, o === "name" ? null : { order: o }, here()); }];
}
