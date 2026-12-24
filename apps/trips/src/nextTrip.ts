// The trip that is on or comes next as text, to keep in a note or to read out: its plan and what is still to pack. Codes, phone
// numbers, addresses and the notes of bookings are never in it (`bare`, worker.ts). Pure.
import type { TripRow } from "./core";
import { daysBetween, dayTitle } from "./days";
import { type PackGroup, type Progress, progressText } from "./packs";
import { whatOf, type Entry, type Layout } from "./plan";
import { toBookText } from "./toBook";
import { type Dated, dayRead, toDoText } from "./todo";

export interface NextOut {
  /** 1, or 0 when no trip is on or coming. */
  count: number;
  trip?: TripRow;
  /** Days from today to its last day. */
  daysLeft?: number;
  /** "Tuscany, in 9 days, 14 to 21 May. 3 of 12 packed. 2 things to book. 1 thing to do before you go." */
  text: string;
  /** What is still to do before it, as boxes to tick: "- [ ] Buy a city card, by Sat 26 Dec". The person's own part on a shared trip. */
  todo: string;
  plan: string;
  packing: string;
  toPack: number;
}

const lineOf = (e: Entry): string => { const what = whatOf(e); return `- ${[e.time, e.text].filter(Boolean).join(" ")}${what ? ` (${what.charAt(0).toLowerCase()}${what.slice(1)})` : ""}`; };

function planOf(l: Layout, today: string): string {
  const dated = new Map<string, Entry[]>();
  for (const e of [...l.days.flatMap((d) => d.entries), ...l.outside]) if (e.day && e.day >= today) dated.set(e.day, [...(dated.get(e.day) ?? []), e]);
  const days = [...dated].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, entries]) => [dayTitle(day), entries] as const);
  return [...days, ...(l.ideas.length ? [["Ideas", l.ideas] as const] : [])].map(([title, entries]) => `### ${title}\n\n${entries.map(lineOf).join("\n")}`).join("\n\n");
}

/** `layout` with what only the person should see already taken out. */
export function nextTrip(row: TripRow | undefined, layout: Layout, groups: readonly PackGroup[], progress: Progress, today: string, toBook = 0, toDo: readonly Dated[] = []): NextOut {
  if (!row || row.status === "past") return { count: 0, text: "", todo: "", plan: "", packing: "", toPack: 0 };
  const left = groups.map((g) => ({ name: g.name, items: g.items.filter((i) => !i.packed) })).filter((g) => g.items.length);
  const when = [row.when.charAt(0).toLowerCase() + row.when.slice(1), row.dates].filter((w, i, all) => w && all.indexOf(w) === i).join(", ");
  return {
    count: 1, trip: row, ...(row.to ? { daysLeft: Math.max(0, daysBetween(today, row.to)) } : {}),
    text: `${row.name}, ${when}.${progress.total ? ` ${progressText(progress)}.` : ""}${toBook ? ` ${toBookText(toBook)}.` : ""}${toDo.length ? ` ${toDoText(toDo.length)}.` : ""}`,
    todo: toDo.map((t) => `- [ ] ${t.text}${t.day ? `, ${dayRead(t.day, today).replace(/^By/, "by")}` : ""}`).join("\n"),
    plan: planOf(layout, today),
    packing: left.map((g) => `### ${g.name}\n\n${g.items.map((i) => `- [ ] ${i.amount > 1 ? `${i.amount} ` : ""}${i.name}`).join("\n")}`).join("\n\n"),
    toPack: progress.total - progress.packed,
  };
}
