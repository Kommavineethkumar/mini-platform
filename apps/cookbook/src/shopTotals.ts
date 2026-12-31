// Which ticked things a total in Spending was for, as Cookbook remembers it (`spent`), so that it does not ask about them again. Pure.

export const SPENT = "spent";
/** Totals that are remembered, and the things of one: a whole list. */
export const THINGS_MAX = 400, TOTALS_MAX = 20;

export interface Total { key: string; ids: string[] }
const isTotal = (v: unknown): v is Total => { const t = v as Total | null; return typeof t === "object" && t !== null && typeof t.key === "string" && Array.isArray(t.ids) && t.ids.every((i) => typeof i === "string"); };
export const readTotals = (v: unknown): Total[] => { const all = (v as { totals?: unknown } | null | undefined)?.totals; return Array.isArray(all) ? all.filter(isTotal) : []; };
/** What is written: nothing at all once there is none. */
export const totalsOut = (totals: readonly Total[]): unknown => (totals.length ? { v: 1, totals: totals.slice(-TOTALS_MAX) } : undefined);
/** Without this thing: it is still to buy again, so the next time it is ticked is another shop. */
export const withoutThing = (v: unknown, id: string): unknown => (readTotals(v).some((t) => t.ids.includes(id)) ? totalsOut(readTotals(v).map((t) => ({ ...t, ids: t.ids.filter((i) => i !== id) })).filter((t) => t.ids.length)) : v);
