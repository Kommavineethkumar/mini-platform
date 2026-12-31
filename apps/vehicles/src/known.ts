// Small things the page can say from what is written down already: what a year cost, how far it is since last time, and what comes
// next after a piece of work. Pure. Money is in thousandths (money.ts).
import { type Book, distanceText, economyText, type PaperRow } from "./core";
import { toKept } from "./money";

/** The way between two numbers of an odometer, without the noise of counting in fractions. */
export const gone = (now: number, then: number): number => Math.round((now - then) * 1000) / 1000;

/** What was paid in one year, for fuel and for work. `without`: entries of that year whose cost is not known. Null when no cost is. */
export function spentIn(book: Pick<Book, "fills" | "works">, year: string): { all: number; fuel: number; work: number; without: number } | null {
  const of = (rows: readonly { day: string; cost?: number }[]) => rows.filter((r) => r.day.startsWith(`${year}-`));
  const sum = (rows: readonly { cost?: number }[]): number => rows.reduce((all, r) => all + (r.cost === undefined ? 0 : toKept(r.cost)), 0);
  const fills = of(book.fills), works = of(book.works), rows = [...fills, ...works], fuel = sum(fills), work = sum(works);
  return fuel + work > 0 ? { all: fuel + work, fuel, work, without: rows.filter((r) => r.cost === undefined).length } : null;
}

/** Under the odometer of a new fill-up: what it showed last time, then how far it went since, and how far on each litre where that can be known. */
export function odometerHint(at: number | null | undefined, amount: number | null | undefined, { full, missed }: { full: boolean; missed: boolean }, book: Book): string | undefined {
  const { odometer: last, vehicle: v } = book;
  if (last === undefined) return undefined;
  const showed = `Last time it showed ${distanceText(last, v)}`;
  if (at === null || at === undefined || at === last) return showed;
  if (at < last) return `${showed}, which is more`;
  // Only from one full tank to the next is it known what was used (core.ts).
  let from: number | undefined, used = amount ?? 0;
  for (const f of [...book.fills].reverse().sort((a, b) => a.odometer - b.odometer)) {
    if (f.missed) from = undefined;
    if (f.full) { from = f.odometer; used = amount ?? 0; } else used += f.amount;
  }
  const each = from !== undefined && full && !missed && amount && at > from ? `, ${economyText((at - from) / used, v)}` : "";
  return `${distanceText(gone(at, last), v)} since last time${each}`;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The usual words, then those the person used themselves, newest first. */
export const offered = (usual: readonly string[], own: readonly string[], most = 4): string[] =>
  [...usual, ...own.filter((w, i) => !usual.some((u) => same(u, w)) && own.findIndex((x) => same(x, w)) === i).slice(0, most)];

const SERVICE = /\bservic/i;
/** Where the next time of this work is written down: the row that is there, or a new one for a service. Null for what has none. */
export function nextOf(work: string, papers: readonly PaperRow[]): { row: PaperRow } | { start: string } | null {
  const row = papers.find((p) => p.what.toLowerCase().includes(work.trim().toLowerCase()) || (SERVICE.test(work) && SERVICE.test(p.what)));
  return row ? { row } : SERVICE.test(work) ? { start: "Next service" } : null;
}
