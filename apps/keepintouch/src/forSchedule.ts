// Birthdays, other dates and the days to say hello, for Schedule to show beside the person's events (`dates.items`,
// developer/dates-items.md). Names and days only: never a note, a gift idea or how to reach someone. Pure.
import type { DateItem, DatesInput } from "@mini/sdk/dates";
import { type Card, comingAll, helloDay } from "./core";
import { addDays, daysBetween } from "./days";

/** A yearly date is looked for once in each stretch of this many days, so none is missed and none comes twice. */
const YEAR = 364;

export function peopleDates(cards: readonly Card[], { from, to }: DatesInput, today: string): DateItem[] {
  const open = (id: string) => ({ view: "main", params: { person: id } });
  const coming: DateItem[] = [];
  for (let start = from; start <= to; start = addDays(start, YEAR + 1)) {
    const end = addDays(start, YEAR);
    for (const c of comingAll(cards, start, daysBetween(start, end < to ? end : to))) {
      const detail = [c.kind === "date" ? c.name : "", c.years, c.hint].filter(Boolean).join(", ");
      coming.push({ id: `${c.id}/${c.kind}/${c.date}/${c.title}`.slice(0, 128), title: c.title, day: c.date, ...(detail ? { detail } : {}), open: open(c.id) });
    }
  }
  const hello = cards.flatMap((c): DateItem[] => {
    const due = helloDay(c), wait = c.later && c.later > (due ?? "") ? c.later : due;
    return due && wait ? [{ id: `${c.id}/hello`, title: `Say hello to ${c.name}`, day: wait < today ? today : wait, open: open(c.id),
      done: { label: "We talked", said: "Noted that you talked", action: "keepintouch.talked.v1", input: { id: c.id } } }] : [];
  });
  return [...coming, ...hello];
}
